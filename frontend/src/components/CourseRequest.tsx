import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Rows3, SlidersHorizontal } from "lucide-react";
import { useState } from "react";

import { InfoTip, TipButton, TipDo, TipPill, TipPoint, TipUsage } from "@/components/InfoTip";
import { Modal } from "@/components/Modal";
import { usePlanCheck } from "@/components/usePlanCheck";
import { SelectMenu } from "@/components/SelectMenu";
import { COMPONENT_WORDS, componentOf, figure, type CoursePlan } from "@/services/coursePlans";
import { rowsPerPart, teaches, type CardSet, type SectionRow } from "@/services/courseCards";
import { isSilent, preferences, spread } from "@/services/courseRequest";
import { merged, whenRowsSaved, type Cell, type PlanTouch } from "@/services/planImpact";
import type { Plan } from "@/services/semesterPlans";
import type { ActiveTeacher } from "@/services/portalLists";
import { EMPTY_REQUEST, updateCourseRequest, updateSection, type Request, type SectionPart } from "@/services/studentDatabase";

const field = "mt-1 block w-full rounded-md border border-[#cbd5e1] px-3 py-2 text-sm font-normal";
const fieldLabel = "block text-xs font-semibold text-[#344054]";

/**
 * What a course asks of the timetable, for every section of it in one set.
 *
 * Six tutorial groups of Pre-calculus want the same thirty-six hours over the same weeks
 * in the same sort of room, and that was typed into six sections. It is said here once.
 *
 * Nothing is pushed into the sections. A section that has been told nothing has been told
 * nothing — it goes on showing a dash, and the two lines stay legible as separate claims
 * about the world. It is the workbook the timetabler receives that puts them together:
 * where a section is silent, its course answers for it.
 */
export function CourseRequestDialog({
  courseId,
  title,
  description,
  held,
  teachers,
  courseSet,
  semesterPlan = null,
  onClose,
  onSaved,
}: {
  courseId: string;
  title: string;
  description: string;
  held: Request;
  teachers: ActiveTeacher[];
  /** The set the course is asked for, and the semester's plan: saving says first what it changes there. */
  courseSet?: CardSet;
  semesterPlan?: Pick<Plan, "sections" | "classes"> | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Request>({ ...EMPTY_REQUEST, ...held });
  const set = (patch: Partial<Request>) => setDraft((current) => ({ ...current, ...patch }));
  const save = useMutation({
    mutationFn: () => updateCourseRequest(courseId, draft),
    onSuccess: onSaved,
  });
  const planCheck = usePlanCheck();
  const nameOf = (teacherId: string) => teachers.find((teacher) => teacher.id === teacherId)?.fullName ?? "";

  return (
    <Modal
      open
      size="wide"
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            // Everything but the hours and the session length, which are set on the plan.
            onClick={() => setDraft({ ...EMPTY_REQUEST, hours: draft.hours, duration: draft.duration, timetabled: draft.timetabled })}
            className="mr-auto text-sm font-semibold text-[#667085] hover:text-[#344054]"
          >
            Clear it
          </button>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-[#667085]">
            Cancel
          </button>
          <button
            type="button"
            disabled={save.isPending}
            onClick={() =>
              planCheck.check(
                courseSet ? courseOnPlan(semesterPlan, courseSet, held, draft, nameOf) : [],
                { title: `Save ${title}?`, confirmLabel: "Save" },
                () => save.mutate(),
              )
            }
            className="rounded-md bg-[#1f4e79] px-4 py-2 text-sm font-semibold text-white disabled:bg-[#9ba8b5]"
          >
            {save.isPending ? "Saving…" : "Save"}
          </button>
          {planCheck.dialog}
        </div>
      }
    >
      {/* The hours and a session's length are set in the open, at the top of the course's plan
          (23 Nov 2026), not in here: what is left is how they are spread, and the rest. */}
      <p className="mb-3 text-xs text-[#667085]">
        Hours and session length: set them at the top of the course&rsquo;s plan, above.
      </p>
      {/* No slot on the Semester plan for any group of it (user, 18 Dec 2026); a row may still say otherwise. */}
      <label className="mb-4 flex items-start gap-2 rounded-md border border-[#e4e8ef] bg-[#fbfcfe] px-3 py-2.5 text-sm text-[#344054]">
        <input
          type="checkbox"
          aria-label={`${title} is not timetabled`}
          checked={draft.timetabled === "no"}
          onChange={(event) => set({ timetabled: event.target.checked ? "no" : "" })}
          className="mt-0.5"
        />
        <span>
          <span className="font-semibold">Not timetabled</span>
          <span className="block text-xs text-[#667085]">
            An internship, a project, a course taught online: no slot on the Semester plan for any group of it. Its CRNs, teachers, hours and
            students stay as they are. A row can still say otherwise in its own dialog.
          </span>
        </span>
      </label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className={`${fieldLabel} sm:col-span-2`}>
          Weeks and sessions per week
          <input aria-label={`Sessions per week for ${title}`} value={draft.sessionsPerWeek} onChange={(event) => set({ sessionsPerWeek: event.target.value })} placeholder="2 sessions — weeks 2 to 14" className={field} />
        </label>
        <label className={fieldLabel}>
          Weeks
          <input aria-label={`Weeks for ${title}`} value={draft.weeks} onChange={(event) => set({ weeks: event.target.value })} placeholder="2–14" className={field} />
        </label>
      </div>

      {/* No "anticipated students": a class is as big as its seats, set on its card. */}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <label className={fieldLabel}>
          Room preference
          <input aria-label={`Room preference for ${title}`} value={draft.roomPref} onChange={(event) => set({ roomPref: event.target.value })} className={field} />
        </label>
        <label className={fieldLabel}>
          Day preference
          <input aria-label={`Day preference for ${title}`} value={draft.dayPref} onChange={(event) => set({ dayPref: event.target.value })} className={field} />
        </label>
        <label className={fieldLabel}>
          Time preference
          <input aria-label={`Time preference for ${title}`} value={draft.timePref} onChange={(event) => set({ timePref: event.target.value })} className={field} />
        </label>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className={fieldLabel}>
          Constraints
          <textarea aria-label={`Constraints for ${title}`} value={draft.constraints} rows={2} onChange={(event) => set({ constraints: event.target.value })} placeholder="Should not be in parallel with G.2" className={field} />
        </label>
        <label className={fieldLabel}>
          Comments
          <textarea aria-label={`Comments for ${title}`} value={draft.comments} rows={2} onChange={(event) => set({ comments: event.target.value })} placeholder="Mutualised with Maths" className={field} />
        </label>
      </div>

      <div className="mt-4 max-w-sm">
        <span className={fieldLabel}>Teacher</span>
        <div className="mt-1">
          <SelectMenu
            label={`Teacher for ${title}`}
            value={draft.teacherId}
            placeholder="Not chosen"
            searchable={teachers.length > 8}
            onChange={(teacherId) => set({ teacherId })}
            options={[{ value: "", label: "Not chosen" }, ...teachers.map((teacher) => ({ value: teacher.id, label: teacher.fullName, searchText: teacher.email }))]}
          />
        </div>
        <span className="mt-1 block text-[11px] text-[#98a2b3]">
          Only worth naming where one person teaches every section of this course. A section that names
          nobody is written out with this name; one that names somebody keeps theirs.
        </span>
      </div>

      <p className="mt-4 border-t border-[#eef1f5] pt-3 text-xs text-[#98a2b3]">
        Nothing here is copied into the sections. They keep whatever they say, blank included — and where
        one is blank, the workbook the timetabler receives is written with what the course asked for.
      </p>
    </Modal>
  );
}

/** The course's own line, at the head of its sections. */
export function CourseRequestLine({
  request,
  scopeCode,
  onEdit,
}: {
  request: Request;
  scopeCode: string;
  onEdit: () => void;
}) {
  const silent = isSilent(request);
  const spreadOver = spread(request);
  const asked = preferences(request);

  return (
    <div className="mb-2.5 rounded-md border border-[#e4e8ef] bg-[#fbfcfe] px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[#8a94a4]">The course asks</span>
          <InfoTip label="What the course asks means" title="What the course asks">
            <TipDo>
              Say once what every {scopeCode} section of this course needs: its hours, its weeks, its room.
            </TipDo>
            <TipPoint>Nothing is copied into the sections: one with its own answer keeps it.</TipPoint>
            <TipPoint>Where a section says nothing, the timetabler&apos;s workbook uses the course&apos;s answer.</TipPoint>
            <TipUsage
              when={<>Six TD groups of <TipPill>MATH-001</TipPill> Pre Calculus all want 36 hours, over the same weeks, in the same sort of room.</>}
              todo={<>Press <TipButton look="link">Say what TD asks for</TipButton> and enter it once.</>}
              then={<>Every TD section without its own hours goes to the timetabler with 36.</>}
              other={<>Only <TipPill>TD 3</TipPill> needs a bigger room: say it on TD 3&apos;s own card. TD 3 keeps its answer; the other TDs still follow the course.</>}
            />
          </InfoTip>
        </span>
        {silent ? (
          <span className="text-xs text-[#98a2b3]">nothing yet — every section speaks for itself</span>
        ) : (
          <>
            {request.hours ? <Pill>{request.hours} h in all</Pill> : null}
            {spreadOver ? <span className="text-[11px] tabular-nums text-[#667085]">{spreadOver}</span> : null}
          </>
        )}
        <button
          type="button"
          onClick={onEdit}
          className="ml-auto text-xs font-semibold text-[#1f4e79] underline-offset-2 hover:underline"
        >
          {silent ? `Say what ${scopeCode} asks for` : "Edit"}
        </button>
      </div>
      {asked ? <p className="mt-1 text-xs leading-5 text-[#667085]">{asked}</p> : null}
    </div>
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-[#cfe0ee] bg-white px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#1f4e79]">
      {children}
    </span>
  );
}

/** A section's hours and session length as typed, or as the course's line has them. */
type Figures = { hours: string; duration: string };

/** One section of a set, or one part of a section handed over, under the course's line. */
type HeldSection = { key: string; row: SectionRow; section: SectionPart; label: string; crn: string };

/** The sections a set teaches, a part each, as the plan reads them: none not taught or retired. */
function sectionsOf(set: CardSet): HeldSection[] {
  return set.rows
    .filter((row) => row.section && teaches(row))
    .flatMap((row) => rowsPerPart(row))
    .flatMap((row) => {
      const section = row.section;
      if (!section || section.retired) return [];
      const group = row.group.label.trim();
      const named = group.toUpperCase().startsWith(set.scope.code.toUpperCase()) ? group : `${set.scope.code} ${group}`;
      const label = (row.parts ?? 1) > 1 ? `${named} · part ${row.partNumber ?? 1}` : named;
      return [{ key: `${row.group.id}:${row.course.id}:${section.majorId}:${section.part || 1}`, row, section, label, crn: section.crn.trim() }];
    });
}

/** Everything a section asks, as it stands, for writing it back with one or two figures changed. */
function requestOf(section: SectionPart): Request {
  return Object.fromEntries(Object.keys(EMPTY_REQUEST).map((key) => [key, section[key as keyof Request]])) as Request;
}

/** Two figures as numbers when both are, so "45" and "45.0" are the same. */
function same(one: string, other: string): boolean {
  const a = Number(one.trim());
  const b = Number(other.trim());
  return one.trim() === other.trim() || (one.trim() !== "" && other.trim() !== "" && Number.isFinite(a) && a === b);
}

/**
 * The course's hours and session length, set at its level for each set it is in (user, 23 Nov
 * 2026: "take the hours out of the hidden 'the course asks'"): typed in the open, at the top
 * of the course's plan. Beside each set (user, 30 Nov 2026), two buttons: its CRNs, each of
 * which may say its own hours and length, in a dialog of their own; and what else the set
 * asks — weeks, rooms, days — which was a list of its own under the table. Under each set, how
 * the plan reads its figures: from here, from the sections when nothing is said here, what
 * stands in the way, and the sections that say otherwise.
 */
export function CourseHours({
  sets,
  plan,
  semesterPlan = null,
  onSaved,
  onAsk,
  labelOf = (each) => each.scope.code,
}: {
  sets: CardSet[];
  plan: CoursePlan | null | undefined;
  /** The semester's Semester plan: saving says first what it changes there (18 Dec 2026). */
  semesterPlan?: Pick<Plan, "sections" | "classes"> | null;
  onSaved: () => void;
  /** What else a set asks of the timetable: its weeks, rooms and days, in the course's dialog. */
  onAsk?: (set: CardSet) => void;
  /** How a set is named in the table: its code, with its cohort when the course is in several. */
  labelOf?: (set: CardSet) => string;
}) {
  const [draft, setDraft] = useState<Record<string, Figures>>(() =>
    Object.fromEntries(sets.map((each) => [each.course.id, { hours: each.course.request.hours, duration: each.course.request.duration }])),
  );
  // The set whose CRNs are open, by its course line; read afresh from the cards each time.
  const [crnsOf, setCrnsOf] = useState("");
  const changed = sets.filter(
    (each) => draft[each.course.id] && (draft[each.course.id].hours.trim() !== each.course.request.hours || draft[each.course.id].duration.trim() !== each.course.request.duration),
  );
  const save = useMutation({
    mutationFn: () =>
      Promise.all(
        changed.map((each) =>
          updateCourseRequest(each.course.id, {
            ...each.course.request,
            hours: draft[each.course.id].hours.trim(),
            duration: draft[each.course.id].duration.trim(),
          }),
        ),
      ),
    onSuccess: onSaved,
  });
  const planCheck = usePlanCheck();
  const small = "block w-full rounded-md border border-[#cbd5e1] px-2 py-1.5 text-sm tabular-nums";
  // Columns: the set, its hours, its session length; the buttons and the plan's reading under them.
  const grid = "grid grid-cols-[minmax(0,1fr)_4.75rem_4.75rem] items-center gap-x-2";
  const nameOf = (each: CardSet) => {
    const component = componentOf({ component: each.course.component || each.scope.code });
    return `${labelOf(each)}${component && component !== each.scope.code ? ` · ${component}` : ""}`;
  };
  const showing = sets.find((each) => each.course.id === crnsOf) ?? null;
  return (
    // As tall as the column it is in, so its box ends where the course's beside it does.
    <div className="flex flex-1 flex-col">
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[#667085]">Hours and session length</p>
      <div className="flex flex-1 flex-col rounded-md border border-[#e4e8ef]">
        {/* The column headings inside the box, so it starts on the same line as the course's. */}
        <div className={`${grid} border-b border-[#eef1f5] px-3 py-1.5 text-[11px] font-semibold text-[#98a2b3]`}>
          <span>Set</span>
          <span>Hours</span>
          <span>Session (h)</span>
        </div>
        <div className="flex-1 divide-y divide-[#eef1f5]">
        {sets.map((each) => {
          const component = componentOf({ component: each.course.component || each.scope.code });
          const read = plan && component ? plan.components[component] : null;
          const name = nameOf(each);
          const value = draft[each.course.id] ?? { hours: "", duration: "" };
          const sections = sectionsOf(each);
          const own = sections.filter((entry) => entry.section.hours.trim() || entry.section.duration.trim()).length;
          // What else it asks, the hours and length being in the boxes: its weeks, rooms, days.
          const request = each.course.request;
          const elseAsked = [spread({ ...request, duration: "" }), preferences(request)].filter(Boolean).join(" · ");
          const notes = [
            read?.source === "sections" && !value.hours ? (
              <span key="from" className="text-[#667085]">From its sections, which agree: type it to set it here.</span>
            ) : null,
            read?.issue ? (
              <span key="issue" className="inline-flex items-start gap-1 font-semibold text-[#8a6116]">
                <AlertTriangle size={11} className="mt-0.5 shrink-0" aria-hidden="true" /> {read.issue}
              </span>
            ) : null,
            read?.exceptions?.length ? (
              <span key="own" className="font-semibold text-[#8a6116]">Own figure: {read.exceptions.join(" · ")}</span>
            ) : null,
          ].filter(Boolean);
          return (
            <div key={each.course.id} className="space-y-1 px-3 py-1.5">
              <div className={grid}>
                <span className="min-w-0 truncate text-sm text-[#344054]" title={name}>
                  <b className="font-semibold text-[#1f4e79]">{name}</b>
                  {component ? <span className="ml-1.5 text-xs text-[#667085]">{COMPONENT_WORDS[component].replace(` (${component})`, "")}</span> : null}
                </span>
                <input
                  aria-label={`Hours for ${name}`}
                  inputMode="decimal"
                  value={value.hours}
                  onChange={(event) => setDraft((current) => ({ ...current, [each.course.id]: { ...value, hours: event.target.value } }))}
                  placeholder={read?.source === "sections" && read.hours ? figure(read.hours) : "—"}
                  className={small}
                />
                <input
                  aria-label={`Session length for ${name}`}
                  inputMode="decimal"
                  value={value.duration}
                  onChange={(event) => setDraft((current) => ({ ...current, [each.course.id]: { ...value, duration: event.target.value } }))}
                  placeholder={read?.source === "sections" && read.length ? figure(read.length) : "1.5"}
                  className={small}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sections.length ? (
                  // The set's CRNs, each with its own figures: a solid pill.
                  <button
                    type="button"
                    aria-label={`The CRNs of ${name}`}
                    onClick={() => setCrnsOf(each.course.id)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#cfe0ee] bg-[#eef4fa] px-2 py-0.5 text-[11px] font-semibold text-[#1f4e79] hover:border-[#1f4e79]"
                  >
                    <Rows3 size={11} aria-hidden="true" />
                    {sections.length} CRN{sections.length === 1 ? "" : "s"}
                    {own ? <span className="font-semibold text-[#8a6116]">· {own} own</span> : null}
                  </button>
                ) : null}
                {onAsk ? (
                  // What else the set asks: the same pill, dashed, as it is said once for the set.
                  <button
                    type="button"
                    aria-label={`What else ${name} asks`}
                    onClick={() => onAsk(each)}
                    title={elseAsked || undefined}
                    className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border border-dashed border-[#98a2b3] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#475467] hover:border-[#1f4e79] hover:text-[#1f4e79]"
                  >
                    <SlidersHorizontal size={11} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{elseAsked ? `Also asks: ${elseAsked}` : "Weeks, room, days…"}</span>
                  </button>
                ) : null}
                {notes.length ? <span className="min-w-0 text-xs leading-snug">{notes}</span> : null}
              </div>
            </div>
          );
        })}
        </div>
        {/* Saved from the box's own foot. */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#eef1f5] px-3 py-2">
          {save.error ? <p role="alert" className="mr-auto text-sm text-[#a6292f]">{(save.error as Error).message}</p> : null}
          <button
            type="button"
            disabled={!changed.length || save.isPending}
            onClick={() =>
              planCheck.check(
                merged(
                  changed.flatMap((each) =>
                    courseOnPlan(semesterPlan, each, each.course.request, {
                      ...each.course.request,
                      hours: draft[each.course.id].hours.trim(),
                      duration: draft[each.course.id].duration.trim(),
                    }),
                  ),
                ),
                { title: "Save the hours?", confirmLabel: "Save the hours" },
                () => save.mutate(),
              )
            }
            className="rounded-md bg-[#1f4e79] px-3 py-1.5 text-sm font-semibold text-white disabled:bg-[#9ba8b5]"
          >
            {save.isPending ? "Saving…" : "Save the hours"}
          </button>
          {planCheck.dialog}
        </div>
      </div>
      {showing ? (
        <CrnFiguresDialog
          key={showing.course.id}
          name={nameOf(showing)}
          sections={sectionsOf(showing)}
          course={{ hours: showing.course.request.hours.trim(), duration: showing.course.request.duration.trim() }}
          semesterPlan={semesterPlan}
          onClose={() => setCrnsOf("")}
          onSaved={() => {
            setCrnsOf("");
            onSaved();
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * One set's CRNs, each with its own hours and session length (user, 30 Nov 2026), in a dialog
 * over the course's record. A box left empty follows the course, whose figure it shows.
 */
function CrnFiguresDialog({
  name,
  sections,
  course,
  semesterPlan = null,
  onClose,
  onSaved,
}: {
  name: string;
  sections: HeldSection[];
  /** The course's own figures for the set, as saved: what an empty box follows. */
  course: Figures;
  semesterPlan?: Pick<Plan, "sections" | "classes"> | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, Figures>>(() =>
    Object.fromEntries(sections.map((entry) => [entry.key, { hours: entry.section.hours, duration: entry.section.duration }])),
  );
  const planCheck = usePlanCheck();
  const changed = sections.filter(
    (entry) => draft[entry.key] && (draft[entry.key].hours.trim() !== entry.section.hours || draft[entry.key].duration.trim() !== entry.section.duration),
  );
  const save = useMutation({
    mutationFn: () =>
      Promise.all(
        changed.map((entry) =>
          updateSection(entry.row.group.id, entry.row.course.id, {
            ...requestOf(entry.section),
            retired: entry.section.retired,
            part: entry.section.part || 1,
            majorId: entry.section.majorId,
            hours: draft[entry.key].hours.trim(),
            duration: draft[entry.key].duration.trim(),
          }),
        ),
      ),
    onSuccess: onSaved,
  });
  const small = "block w-full rounded-md border border-[#cbd5e1] px-2 py-1.5 text-sm tabular-nums";
  const grid = "grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_minmax(0,11rem)] items-center gap-x-3";
  const follows = [course.hours && `${course.hours} h`, course.duration && `sessions of ${course.duration} h`].filter(Boolean).join(", ");
  return (
    <Modal
      open
      title={`CRNs of ${name}`}
      description={`Each CRN's own hours and session length. A box left empty follows the course${follows ? `: ${follows}` : ", which says none yet"}.`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-3">
          {save.error ? <p role="alert" className="mr-auto text-sm text-[#a6292f]">{(save.error as Error).message}</p> : null}
          <button type="button" onClick={onClose} className="rounded-md border border-[#cbd5e1] px-3 py-1.5 text-sm font-semibold text-[#344054]">
            Cancel
          </button>
          <button
            type="button"
            disabled={!changed.length || save.isPending}
            onClick={() =>
              planCheck.check(
                whenRowsSaved(
                  semesterPlan,
                  changed.map((entry) => ({
                    cell: { groupId: entry.row.group.id, courseId: entry.row.course.id, majorId: entry.section.majorId || "", part: entry.section.part || 1 },
                    rowName: entry.label,
                    hours: { from: entry.section.hours.trim() || course.hours, to: draft[entry.key].hours.trim() || course.hours },
                    duration: { from: entry.section.duration.trim() || course.duration, to: draft[entry.key].duration.trim() || course.duration },
                  })),
                ),
                { title: `Save the CRNs of ${name}?`, confirmLabel: "Save the CRNs" },
                () => save.mutate(),
              )
            }
            className="rounded-md bg-[#1f4e79] px-3 py-1.5 text-sm font-semibold text-white disabled:bg-[#9ba8b5]"
          >
            {save.isPending ? "Saving…" : "Save the CRNs"}
          </button>
          {planCheck.dialog}
        </div>
      }
    >
      <div className={`${grid} px-1 pb-1 text-[11px] font-semibold text-[#98a2b3]`}>
        <span>CRN</span>
        <span>Hours</span>
        <span>Session (h)</span>
        <span />
      </div>
      <div className="space-y-1.5">
        {sections.map((entry) => {
          const typed = draft[entry.key] ?? { hours: "", duration: "" };
          const label = `${entry.label}${entry.crn ? ` · CRN ${entry.crn}` : ""}`;
          const differs =
            (typed.hours.trim() && course.hours && !same(typed.hours, course.hours)) ||
            (typed.duration.trim() && course.duration && !same(typed.duration, course.duration));
          const repeats =
            !differs &&
            ((typed.hours.trim() && course.hours && same(typed.hours, course.hours)) ||
              (typed.duration.trim() && course.duration && same(typed.duration, course.duration)));
          return (
            <div key={entry.key} className={`${grid} px-1`}>
              <span className="min-w-0 truncate text-sm text-[#344054]" title={label}>
                {entry.label}
                {entry.crn ? <span className="ml-1.5 tabular-nums text-[#667085]">{entry.crn}</span> : null}
              </span>
              <input
                aria-label={`Hours for ${label}`}
                inputMode="decimal"
                value={typed.hours}
                onChange={(event) => setDraft((current) => ({ ...current, [entry.key]: { ...typed, hours: event.target.value } }))}
                placeholder={course.hours || "—"}
                className={small}
              />
              <input
                aria-label={`Session length for ${label}`}
                inputMode="decimal"
                value={typed.duration}
                onChange={(event) => setDraft((current) => ({ ...current, [entry.key]: { ...typed, duration: event.target.value } }))}
                placeholder={course.duration || "—"}
                className={small}
              />
              <span className="min-w-0 text-xs leading-snug">
                {differs ? (
                  <span className="font-semibold text-[#8a6116]">Its own figure</span>
                ) : repeats ? (
                  <span className="text-[#667085]">Same as the course: clear it to follow it</span>
                ) : typed.hours.trim() || typed.duration.trim() ? (
                  <span className="text-[#667085]">Its own figure</span>
                ) : (
                  <span className="text-[#98a2b3]">Follows the course</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/**
 * Every class a set's course is on the Semester plan, with what each says of its own: a row with
 * no section yet is a class too, following the course in everything; a retired part is none.
 */
function classesOf(
  set: CardSet,
): { cell: Cell; rowName: string; hours: string; duration: string; teacher: string; timetabled: string }[] {
  return set.rows.filter(teaches).flatMap((row) => {
    const rowName = `${set.scope.code} ${row.group.label}`;
    if (!row.section) {
      return [
        { cell: { groupId: row.group.id, courseId: row.course.id, majorId: "", part: 1 }, rowName, hours: "", duration: "", teacher: "", timetabled: "" },
      ];
    }
    return rowsPerPart(row).flatMap((each) => {
      const part = each.section;
      if (!part || part.retired) return [];
      return [
        {
          cell: { groupId: row.group.id, courseId: row.course.id, majorId: part.majorId || "", part: part.part || 1 },
          rowName,
          hours: part.hours.trim(),
          duration: part.duration.trim(),
          teacher: part.teacherId || part.teacher.trim(),
          timetabled: part.timetabled ?? "",
        },
      ];
    });
  });
}

/**
 * What a course's own figures, changed for one set, change on the Semester plan (18 Dec 2026):
 * the classes that say nothing of their own follow the course, so its hours, session length and
 * teacher are theirs.
 */
function courseOnPlan(
  plan: Pick<Plan, "sections" | "classes"> | null | undefined,
  set: CardSet,
  from: Pick<Request, "hours" | "duration" | "teacherId" | "timetabled">,
  to: Pick<Request, "hours" | "duration" | "teacherId" | "timetabled">,
  nameOf: (teacherId: string) => string = () => "",
): PlanTouch[] {
  return whenRowsSaved(
    plan,
    classesOf(set).map((each) => ({
      cell: each.cell,
      rowName: each.rowName,
      hours: each.hours ? undefined : { from: from.hours.trim(), to: to.hours.trim() },
      duration: each.duration ? undefined : { from: from.duration.trim(), to: to.duration.trim() },
      teacher: each.teacher || from.teacherId === to.teacherId ? undefined : { from: nameOf(from.teacherId), to: nameOf(to.teacherId) },
      // A row saying its own "yes" or "no" does not follow its course.
      untimed: each.timetabled ? undefined : { from: from.timetabled === "no", to: to.timetabled === "no" },
    })),
  );
}
