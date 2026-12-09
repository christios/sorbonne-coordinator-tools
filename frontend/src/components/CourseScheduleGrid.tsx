import { AlertTriangle, CalendarX, Check, ListOrdered, Wand2 } from "lucide-react";
import { Popover } from "radix-ui";
import { Fragment, useState, type FormEvent, type KeyboardEvent } from "react";

import { PeriodMark } from "@/components/PeriodMark";
import {
  COMPONENT_WORDS,
  examWords,
  figure,
  heldOf,
  holidayWords,
  hoursLaidOut,
  orderChoices,
  orderWords,
  paceOf,
  paceWords,
  rowsOf,
  rowWords,
  sessionLengths,
  sessionsWords,
  sessionsOf,
  shortenedBy,
  notMadeUpBy,
  spreadMakingUp,
  startsWithoutCm,
  usualIn,
  weekLengths,
  withExams,
  withWeeksOff,
  type Component,
  type CoursePlan,
  type Exams,
  type Layout,
  type Lengths,
  type Pace,
  type PlanRow,
  type RowKey,
  type TeachingWeek,
  type WeekColumn,
} from "@/services/coursePlans";
import { formatDayAndMonth } from "@/services/weekSchedule";

/** The most sessions of one component a week can hold, and one session's longest, as the server allows. */
const MOST_SESSIONS = 7;
const LONGEST_SESSION = 8;
/** The row names' column, and the narrowest a week's column gets before the grid scrolls (in rem): 17 weeks and a break fit in 46rem. */
const LABEL_REM = 10;
const WEEK_REM = 2;

/**
 * A course's weeks as the grid edits them: the sessions in each week, the weeks of another
 * length, the sessions that are exams, and the order of a week's kinds (26 Nov 2026).
 */
export type ScheduleDraft = { weeks: Layout; lengths: Lengths; exams?: Exams; cmFirst?: boolean; tdBeforeTp?: boolean };

/**
 * One course's sessions, week by week: a row for each of CM, TD and TP the coordinators gave
 * hours to, a column for each teaching week, and in each cell how many sessions fall that week.
 *
 * Under a box, the hours its sessions make. A week whose sessions last longer or shorter than
 * usual — a three-hour exam — is said by pressing those hours (18 Nov 2026), and shows them in
 * amber. Each row says how its hours add up against the target the coordinators set — "24 of
 * 24 h", green once it does, red with a warning under the grid once it goes over (24 Nov 2026).
 * The targets are not the lead's to change: a lead who disagrees says so in the note. Where a
 * coordinator lays a course out, a row can also be spread evenly at a press; the lead's own
 * step has no such button (24 Nov 2026).
 *
 * Under each row, its pace (23 Nov 2026): a bar for each week's hours against the dashed line
 * of an even week, the weeks off an even pace in amber, and a few words on how it stands —
 * "Evenly spread", "Too many sessions in weeks 1–3" — so a lead sees at once whether the
 * sessions are spread over the semester or bunched up.
 *
 * A week off between two teaching weeks shows as a grey column with an empty dashed box, so
 * nobody counts on a class there; a week holding sessions and a holiday says so under the grid
 * — "Week 9 has a holiday (Wed 10 Mar, Eid al-Fitr): no class that day." (24 Nov 2026).
 *
 * After a professor's feedback (26 Nov 2026): a session can be marked as an exam in the same
 * panel as its length, and its week's box then shows an E; under the grid, two tick boxes say
 * whether, in a week holding both, the CM comes before the TD and TP and the TD before the TP;
 * and a course whose first week with sessions has no CM is warned, never stopped.
 *
 * In a period with shorter sessions (Ramadan, 7 Dec 2026), the weeks it holds are marked, a session
 * at the usual length lasts the period's shorter one and counts so, and a row the period leaves
 * short says by how much, to be made up in other weeks: the total doesn't change.
 */
export function CourseScheduleGrid({
  plan,
  weeks,
  value,
  onChange,
  label,
  hint = true,
  only,
  spreadable = false,
}: {
  plan: Pick<CoursePlan, "courseCode" | "components" | "parts" | "shorter" | "notMadeUp">;
  weeks: TeachingWeek[];
  value: ScheduleDraft;
  /** Absent for the grid to read only. */
  onChange?: (value: ScheduleDraft) => void;
  /** What the grid is called to a screen reader: the course. */
  label?: string;
  /** The line under the grid on pressing the hours: off where the page says it already, as the lead's step does. */
  hint?: boolean;
  /** One component's rows alone, as a Groups & CRNs card shows its own: its CM, its TD. */
  only?: Component;
  /** A "Spread evenly" button on each row, for a coordinator laying the course out; never in the lead's step. */
  spreadable?: boolean;
}) {
  // A row for each component, and for each part of its groups taught in parts (25 Nov 2026).
  const rows = rowsOf(plan).filter((row) => !only || row.component === only);
  const editable = Boolean(onChange);
  const numbers = weeks.map((week) => week.week);
  const { weeks: layout, lengths } = value;
  const exams = value.exams ?? {};
  // Every change keeps the rest of the draft: the order ticks ride along with the weeks.
  const emit = (patch: Partial<ScheduleDraft>) => onChange?.({ ...value, exams, ...patch });
  // The order tick boxes the course has, and a first week with sessions but no CM; never on one component's rows alone.
  const choices = only ? { cm: null, td: false } : orderChoices(plan);
  const opener = only ? null : startsWithoutCm(plan, layout, numbers);
  const asked = orderWords({ ...plan, cmFirst: value.cmFirst, tdBeforeTp: value.tdBeforeTp });
  const examLines = examWords(exams);
  // The rows whose sessions make more hours than the coordinators set: said under the grid.
  const over = rows
    .filter((row) => row.held.length)
    .map((row) => ({ component: row.key, done: hoursLaidOut(plan, layout, row.key, lengths), set: row.held.hours ?? 0 }))
    .filter(({ done, set }) => done - set > 0.01);
  // The weeks off between teaching weeks, as dashed columns: nothing can be put in them.
  const columns = withWeeksOff(weeks);
  // The weeks with a holiday that hold sessions: a class falling on that day is not held.
  const holidayWeeks = weeks.filter(
    (week) => week.holidays.length && rows.some((row) => (layout[row.key]?.[String(week.week)] ?? 0) > 0),
  );
  // The rows a period's shorter sessions leave short (Ramadan): how much it takes, and what is still to make up.
  const shortRows = rows
    .filter((row) => row.held.length)
    .flatMap((row) => {
      const taken = shortenedBy(plan, layout, row.key, lengths, weeks);
      const left = (row.held.hours ?? 0) - hoursLaidOut(plan, layout, row.key, lengths);
      return taken.length && left > 0.01 ? [{ row: row.key, taken, left }] : [];
    });
  // What a period takes that the course needn't make up (Foundation Year in Ramadan, 9 Dec 2026): said, never asked for.
  const excusedRows = rows
    .filter((row) => row.held.length)
    .flatMap((row) => {
      const excused = notMadeUpBy(plan, layout, row.key, lengths, weeks);
      return excused.length ? [{ row: row.key, excused }] : [];
    });

  /**
   * A week's own session lengths for a component, one per session, or back to the usual length
   * with null — and back to it too when every one is the usual length; nothing empty kept.
   */
  const withLengths = (current: Lengths, component: RowKey, week: number, hours: number[] | null): Lengths => {
    const usual = heldOf(plan, component)?.length ?? 0;
    const row = { ...(current[component] ?? {}) };
    if (hours === null || hours.every((each) => Math.abs(each - usual) < 0.001)) delete row[String(week)];
    else row[String(week)] = hours;
    const next: Lengths = { ...current, [component]: row };
    if (!Object.keys(row).length) delete next[component];
    return next;
  };
  const set = (component: RowKey, week: number, wanted: number) => {
    const count = Math.max(0, Math.min(MOST_SESSIONS, wanted));
    const row = { ...(layout[component] ?? {}) };
    if (count > 0) row[String(week)] = count;
    else delete row[String(week)];
    // The week's own lengths follow its sessions: a session added lasts the usual length, one
    // taken away takes its length with it, and a week with none keeps no length of its own.
    const own = lengths[component]?.[String(week)];
    const kept = own && count ? sessionLengths(heldOf(plan, component)?.length ?? 0, own, count) : null;
    // Its exams too: one past the week's sessions goes with the session taken away.
    emit({
      weeks: { ...layout, [component]: row },
      lengths: withLengths(lengths, component, week, kept),
      exams: withExams(exams, component, week, exams[component]?.[String(week)] ?? [], count),
    });
  };
  const keys = (component: RowKey, week: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    const held = layout[component]?.[String(week)] ?? 0;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      set(component, week, held + 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      set(component, week, held - 1);
    }
  };

  return (
    <div>
      {/*
        * The whole semester in view (25 Nov 2026): the weeks share the width equally, each down to
        * WEEK_REM; only narrower than that — a phone — does the grid scroll sideways.
        */}
      <div className="overflow-x-auto rounded-lg border border-[#d0d5dd]">
        <table
          aria-label={label ?? `${plan.courseCode} week by week`}
          className="w-full table-fixed border-separate border-spacing-0 text-sm"
          style={{ minWidth: `${LABEL_REM + columns.length * WEEK_REM}rem` }}
        >
          <thead>
            <tr className="bg-[#f5f7fa] text-[11px] text-[#475467]">
              <th
                scope="col"
                style={{ width: `${LABEL_REM}rem` }}
                className="sticky left-0 z-10 border-b border-r border-[#d0d5dd] bg-[#f5f7fa] px-3 py-1.5 text-left font-semibold uppercase tracking-wide"
              >
                Teaching week
              </th>
              {columns.map((column) => {
                if (column.off !== undefined) {
                  return (
                    <th
                      key={`off-${column.off}`}
                      scope="col"
                      title={`Week of ${formatDayAndMonth(column.off)}: no classes`}
                      className="border-b border-[#d0d5dd] bg-[#f2f4f7] px-0 py-1.5 text-center font-normal"
                    >
                      <span className="block text-[10px] font-semibold uppercase leading-4 tracking-wide text-[#98a2b3]">Off</span>
                      <span className="block whitespace-nowrap text-[10px] tracking-tight text-[#98a2b3]">{formatDayAndMonth(column.off)}</span>
                      <span aria-hidden="true" className="mt-0.5 block h-1.5" />
                    </th>
                  );
                }
                const { week } = column;
                const holiday = week.holidays.map((day) => `${formatDayAndMonth(day.date)}${day.label ? `: ${day.label}` : ""}`).join("\n");
                const shorter = week.shorter ? `${week.shorter.label}: shorter sessions this week (${cutsWords(week.shorter.cuts)})` : "";
                const said = [holiday ? `Holiday in this week — ${holiday}` : "", shorter].filter(Boolean).join("\n");
                return (
                  <th
                    key={week.week}
                    scope="col"
                    title={said || undefined}
                    className={`border-b border-[#d0d5dd] px-0 py-1.5 text-center font-semibold ${week.shorter ? "bg-[#e6f4f1]" : ""}`}
                  >
                    <span className="block leading-4 text-[#171717]">{week.week}</span>
                    {week.monday ? (
                      <span className="block whitespace-nowrap text-[10px] font-normal tracking-tight text-[#667085]">{formatDayAndMonth(week.monday)}</span>
                    ) : null}
                    {/* The dot's line is kept in every week, so a week with a holiday, or in Ramadan, lines up with the rest. */}
                    <span className="mt-0.5 flex h-1.5 items-center justify-center gap-0.5">
                      {holiday ? <span className="block h-1.5 w-1.5 rounded-full bg-[#d99b1c]" aria-label="A holiday falls in this week" /> : null}
                      {week.shorter ? (
                        <span className="block h-1 w-3 rounded-full bg-[#2b8a7a]" aria-label={`${week.shorter.label}: shorter sessions this week`} />
                      ) : null}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              // The row's key for its weeks, "CM" or "CM:2"; its words, "CM" or "CM part 2".
              const component = row.key;
              const words = rowWords(row.key);
              const target = row.held;
              const usual = target.length ?? 0;
              const done = hoursLaidOut(plan, layout, component, lengths);
              const sessions = sessionsOf(layout[component]);
              const met = Math.abs(done - (target.hours ?? 0)) < 0.01;
              const tooMany = done - (target.hours ?? 0) > 0.01;
              const pace = paceOf(plan, layout, lengths, component, numbers);
              if (!usual) {
                // Hours but no session length: nothing to lay out in sessions until Groups & CRNs says one.
                return (
                  <tr key={component}>
                    <th scope="row" className="sticky left-0 z-10 border-b border-r border-[#d0d5dd] bg-white px-3 py-2 text-left align-top font-normal">
                      <RowName row={row} />
                      <span className="mt-1 block text-sm font-semibold tabular-nums text-[#8a6116]">{figure(target.hours ?? 0)} h</span>
                    </th>
                    <td colSpan={columns.length} className="border-b border-[#d0d5dd] bg-[#fdf9ee] px-3 py-2 text-sm text-[#8a6116]">
                      {target.issue || "No session length in Groups & CRNs yet"}, so its weeks can&rsquo;t be laid out.
                    </td>
                  </tr>
                );
              }
              return (
                <Fragment key={component}>
                <tr>
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 border-r border-[#d0d5dd] bg-white px-3 py-2 text-left align-top font-normal ${pace ? "" : "border-b"}`}
                  >
                    <RowName row={row} />
                    {/* The running total against the locked target: green once they meet, red past it. */}
                    <span
                      data-total={component}
                      className={`mt-1 flex items-center gap-1 text-sm font-semibold tabular-nums ${
                        met ? "text-[#2e7d55]" : tooMany ? "text-[#a6292f]" : "text-[#8a6116]"
                      }`}
                      title={`${sessions} session${sessions === 1 ? "" : "s"}`}
                    >
                      {met ? <Check size={14} aria-hidden="true" /> : tooMany ? <AlertTriangle size={14} aria-hidden="true" /> : null}
                      {figure(done)} of {figure(target.hours ?? 0)} h
                    </span>
                    {editable && spreadable ? (
                      <button
                        type="button"
                        // A fresh even spread, every session at the usual length.
                        onClick={() => {
                          const rest = { ...lengths };
                          delete rest[component];
                          const noExams = { ...exams };
                          delete noExams[component];
                          // A part too over every week: the parts are interspersed through the term. Ramadan's time made up.
                          emit({ weeks: { ...layout, [component]: spreadMakingUp(plan, component, numbers) }, lengths: rest, exams: noExams });
                        }}
                        className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1f4e79] hover:underline"
                      >
                        <Wand2 size={12} aria-hidden="true" /> Spread evenly
                      </button>
                    ) : null}
                  </th>
                  {columns.map((column) => {
                    if (column.off !== undefined) return <WeekOff key={`off-${column.off}`} monday={column.off} editable={editable} />;
                    const { week } = column;
                    const count = layout[component]?.[String(week.week)] ?? 0;
                    // Each session as it counts: a usual one shorter where a period shortens it (Ramadan).
                    const each = weekLengths(plan, lengths, component, week.week, count);
                    const hours = each.reduce((sum, one) => sum + one, 0);
                    const own = String(week.week) in (lengths[component] ?? {});
                    const weekUsual = usualIn(plan, component, week.week);
                    const cut = week.shorter && weekUsual < usual - 0.001 ? week.shorter.label : "";
                    // The week's exams, by their place among its sessions: the box shows an E.
                    const examPlaces = exams[component]?.[String(week.week)] ?? [];
                    const exam = count > 0 && examPlaces.length > 0;
                    const examSaid = exam ? ` · exam: ${count === 1 ? "the session" : `session ${examPlaces.join(" and ")}`}` : "";
                    return (
                      <td
                        key={week.week}
                        className={`border-b border-[#eef1f5] px-0.5 py-1 text-center align-middle ${
                          week.holidays.length ? "bg-[#fdf9ee]" : week.shorter ? "bg-[#f1f9f7]" : ""
                        }`}
                      >
                        {editable ? (
                          <span className="relative mx-auto block w-full max-w-9">
                          <input
                            aria-label={`${words} sessions in week ${week.week}`}
                            title={
                              count
                                ? `${count} ${words} session${count === 1 ? "" : "s"} in week ${week.week}: ${sessionsWords(each)}${examSaid}`
                                : `How many ${words} sessions in week ${week.week}: each is ${figure(weekUsual)} h${cut ? ` (${cut})` : ""}`
                            }
                            inputMode="numeric"
                            value={count ? String(count) : ""}
                            placeholder="·"
                            onFocus={(event) => event.target.select()}
                            onKeyDown={keys(component, week.week)}
                            onChange={(event) => {
                              const typed = event.target.value.replace(/\D/g, "").slice(-1);
                              set(component, week.week, typed ? Number(typed) : 0);
                            }}
                            className={`block h-8 w-full min-w-0 rounded border text-center text-sm tabular-nums placeholder:text-[#c8d0da] focus:border-[#1f4e79] focus:outline-none focus:ring-1 focus:ring-[#1f4e79] ${
                              count
                                ? exam
                                  ? "border-[#9e77ed] bg-[#f4f0fd] font-semibold text-[#53389e]"
                                  : own
                                    ? "border-[#d99b1c] bg-[#fdf6e3] font-semibold text-[#8a6116]"
                                    : "border-[#9fb6cf] bg-[#eef4fa] font-semibold text-[#1f4e79]"
                                : "border-[#d0d5dd] bg-white"
                            }`}
                          />
                          {exam ? <ExamMark /> : null}
                          </span>
                        ) : (
                          <span
                            title={exam ? `Week ${week.week}${examSaid}` : undefined}
                            className={`relative mx-auto block w-full max-w-7 tabular-nums ${count ? (exam ? "font-semibold text-[#53389e]" : own ? "font-semibold text-[#8a6116]" : "font-semibold text-[#1f4e79]") : "text-[#c8d0da]"}`}
                          >
                            {count || "·"}
                            {exam ? <ExamMark /> : null}
                          </span>
                        )}
                        {/* The hours the box makes; pressed, the week's own session length. */}
                        {count && editable ? (
                          <WeekLength
                            component={words}
                            week={week.week}
                            lengths={each}
                            usual={weekUsual}
                            period={cut}
                            own={own}
                            exams={examPlaces}
                            onChange={(next, places) =>
                              emit({
                                // A session left at the period's shorter length is a usual one: the cut stays the period's, never saved.
                                lengths: withLengths(
                                  lengths,
                                  component,
                                  week.week,
                                  next && cut ? next.map((one) => (Math.abs(one - weekUsual) < 0.001 ? usual : one)) : next,
                                ),
                                exams: withExams(exams, component, week.week, places, count),
                              })
                            }
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 block h-3.5 whitespace-nowrap text-[10px] leading-3 tabular-nums ${
                              own ? "font-bold text-[#8a6116]" : cut && count ? "font-semibold text-[#1f6f62]" : "text-[#667085]"
                            }`}
                          >
                            {count ? `${figure(hours)} h` : ""}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
                {pace ? <PaceRow component={component} words={words} pace={pace} columns={columns} /> : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {over.length ? (
        // More hours than set: a warning, never a refusal — the lead may mean it, and says why in the note.
        <div role="status" data-over="" className="mt-1.5 flex gap-2 rounded-md border border-[#f4c7c3] bg-[#fef3f2] px-3 py-2 text-sm text-[#a6292f]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            {over.map(({ component, done, set }) => (
              <p key={component} className="font-semibold">
                {rowWords(component)}: {figure(done)} h, {figure(done - set)} h more than the {figure(set)} h set.
              </p>
            ))}
            <p className="text-xs text-[#8f2a2f]">Take some sessions out, or say why in the note.</p>
          </div>
        </div>
      ) : null}
      {holidayWeeks.length ? (
        // A class planned on a holiday is not held: said, never refused — the day may not be the class's.
        <div role="status" data-holidays="" className="mt-1.5 flex gap-2 rounded-md border border-[#e5c27a] bg-[#fdf9ee] px-3 py-2 text-sm text-[#8a6116]">
          <CalendarX size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            {holidayWeeks.map((week) => (
              <p key={week.week}>{holidayWords(week)}</p>
            ))}
          </div>
        </div>
      ) : null}
      {shortRows.length ? (
        // Ramadan's shorter sessions count at their real length (7 Dec 2026): the course makes the time up elsewhere.
        <div role="status" data-shorter="" className="mt-1.5 flex gap-2 rounded-md border border-[#9ccfc4] bg-[#f1f9f7] px-3 py-2 text-sm text-[#1f6f62]">
          <PeriodMark name={shortRows[0].taken[0]?.icon} size={15} className="mt-0.5 shrink-0" />
          <div>
            {shortRows.map(({ row, taken, left }) => (
              <p key={row}>
                <b className="font-semibold">
                  {taken.map((each) => `${each.label} takes ${figure(each.hours)} h off the ${rowWords(row)}`).join("; ")}
                </b>
                : add sessions in other weeks, or lengthen one ({figure(left)} h still to make up).
              </p>
            ))}
          </div>
        </div>
      ) : null}
      {excusedRows.length ? (
        <div role="status" data-not-made-up="" className="mt-1.5 flex gap-2 rounded-md border border-[#cfe3de] bg-[#f6fbfa] px-3 py-2 text-sm text-[#1f6f62]">
          <PeriodMark name={excusedRows[0].excused[0]?.icon} size={15} className="mt-0.5 shrink-0" />
          <div>
            {excusedRows.map(({ row, excused }) => (
              <p key={row}>
                {excused
                  .map((each) => `${each.label} takes ${figure(each.hours)} h off the ${rowWords(row)}: no need to make it up for ${each.for.join(", ")}`)
                  .join("; ")}
                .
              </p>
            ))}
          </div>
        </div>
      ) : null}
      {opener ? (
        // The first session of a semester is usually a CM (26 Nov 2026): said, never refused.
        <div role="status" data-first-cm="" className="mt-1.5 flex gap-2 rounded-md border border-[#e5c27a] bg-[#fdf9ee] px-3 py-2 text-sm text-[#8a6116]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>
            Week {opener.week}, the first with sessions, has {opener.kinds.join(" and ")} but no CM. The semester usually starts
            with a CM: put one in week {opener.week}, or start the {opener.kinds.join(" and ")} later.
          </p>
        </div>
      ) : null}
      {examLines.length ? (
        <p data-exams="" className="mt-1.5 flex items-center gap-1.5 text-xs text-[#53389e]">
          <span aria-hidden="true" className="rounded-sm bg-[#6941c6] px-[3px] text-[9px] font-bold leading-3 text-white">
            E
          </span>
          {examLines.join(" · ")}
        </p>
      ) : null}
      {editable && rows.length && (choices.cm || choices.td || hint) ? (
        // One quiet line under the grid (26 Nov 2026: the text was overwhelming): the order on the left and, where no
        // cards above say it (hint), how to change a length or mark an exam on the right. Why the order matters is in
        // the hover text, not on the page.
        <div data-order="" className="mt-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-xs text-[#475467]">
          {choices.cm || choices.td ? (
            <div
              role="group"
              aria-label="In the same week"
              title="Tick when students need one before the other: that week's sessions are then timetabled in that order."
              className="flex flex-wrap items-center gap-x-4 gap-y-1"
            >
              <span className="flex items-center gap-1.5 font-semibold text-[#344054]">
                <ListOrdered size={13} aria-hidden="true" /> In the same week:
              </span>
              {choices.cm ? (
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(value.cmFirst)}
                    onChange={(event) => emit({ cmFirst: event.target.checked })}
                    className="h-3.5 w-3.5 accent-[#1f4e79]"
                  />
                  CM before {choices.cm.join("/")}
                </label>
              ) : null}
              {choices.td ? (
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(value.tdBeforeTp)}
                    onChange={(event) => emit({ tdBeforeTp: event.target.checked })}
                    className="h-3.5 w-3.5 accent-[#1f4e79]"
                  />
                  TD before TP
                </label>
              ) : null}
            </div>
          ) : (
            <span />
          )}
          {hint ? (
            <p className="flex items-center gap-1.5 text-[#667085]">
              <span aria-hidden="true" className="rounded-sm bg-[#6941c6] px-[3px] text-[9px] font-bold leading-3 text-white">
                E
              </span>
              Longer session or exam? Press the hours under its week.
            </p>
          ) : null}
        </div>
      ) : !editable && asked.length ? (
        <p data-order="" className="mt-1.5 flex items-center gap-1.5 text-xs text-[#475467]">
          <ListOrdered size={13} aria-hidden="true" />
          <span>
            <b className="font-semibold">In the same week:</b> {asked.join(" · ")}
          </span>
        </p>
      ) : null}
    </div>
  );
}

/** An exam among the week's sessions: a small E in the box's corner. */
function ExamMark() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -right-1 -top-1 rounded-sm bg-[#6941c6] px-[3px] text-[8px] font-bold leading-[10px] text-white"
    >
      E
    </span>
  );
}

/**
 * A row's pace: how it stands, in words, beside a bar for each week's hours — the dashed line
 * an even week, the weeks off an even pace in amber.
 */
function PaceRow({ component, words, pace, columns }: { component: RowKey; words: string; pace: Pace; columns: WeekColumn[] }) {
  const off = pace.state === "ahead" || pace.state === "behind";
  // Tall enough for the busiest week and for twice an even one, so the line sits inside.
  const top = Math.max(...pace.weeks.map((week) => week.hours), pace.perWeek * 2, 0.01);
  const line = pace.perWeek ? `${(pace.perWeek / top) * 100}%` : "";
  return (
    <tr data-pace={component}>
      <th scope="row" className="sticky left-0 z-10 border-b border-r border-[#d0d5dd] bg-white px-3 pb-2 text-left align-top font-normal">
        <span className="sr-only">{words} pace: </span>
        {pace.state === "unset" ? (
          <span className="block text-[11px] leading-snug text-[#667085]">{paceWords(pace)}</span>
        ) : pace.state === "even" ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2e7d55]">
            <Check size={12} aria-hidden="true" /> {paceWords(pace)}
          </span>
        ) : (
          <span className="block text-[11px] leading-snug text-[#8a6116]">
            <span className="flex gap-1 font-semibold">
              <AlertTriangle size={12} className="mt-px shrink-0" aria-hidden="true" /> {paceWords(pace)}
            </span>
            {pace.usual ? <span className="block pl-4">Aim for {pace.usual}</span> : null}
          </span>
        )}
      </th>
      {columns.map((column) => {
        if (!column.week) return <td key={`off-${column.off}`} aria-hidden="true" className="border-b border-[#d0d5dd] bg-[#f2f4f7]" />;
        const week = pace.weeks.find((each) => each.week === column.week.week);
        // Outside a part's stretch: no bar, and nothing to be off.
        if (!week) return <td key={column.week.week} aria-hidden="true" className="border-b border-[#d0d5dd]" />;
        return (
        <td
          key={week.week}
          aria-hidden="true"
          className={`border-b border-[#d0d5dd] px-0.5 pb-1.5 align-bottom ${week.off ? "bg-[#fdf3dc]" : ""}`}
        >
          {pace.state === "unset" ? null : (
            <span className="relative mx-auto block h-6 w-full">
              {week.hours ? (
                <span
                  className={`absolute bottom-0 left-1/2 w-3 -translate-x-1/2 rounded-t-sm ${off && week.off ? "bg-[#d99b1c]" : "bg-[#9fb6cf]"}`}
                  style={{ height: `${Math.max(8, (week.hours / top) * 100)}%` }}
                />
              ) : null}
              {line ? <span className="absolute inset-x-0 border-t border-dashed border-[#667085]" style={{ bottom: line }} /> : null}
            </span>
          )}
        </td>
        );
      })}
    </tr>
  );
}

/** A week off between two teaching weeks: an empty dashed box where the sessions would go, nothing to fill in. */
function WeekOff({ monday, editable }: { monday: string; editable: boolean }) {
  return (
    <td className="border-b border-[#eef1f5] bg-[#f2f4f7] px-0.5 py-1 text-center align-middle">
      <span
        role="img"
        aria-label={`Week of ${formatDayAndMonth(monday)}: no classes`}
        title="Week off: no classes"
        className={`mx-auto block w-full rounded border-[1.5px] border-dashed border-[#98a2b3] ${editable ? "h-8 max-w-9" : "h-5 max-w-7"}`}
      />
      <span aria-hidden="true" className="mt-0.5 block h-3.5" />
    </td>
  );
}

/**
 * The hours under a filled box, pressed to say how long that week's sessions last: one length
 * for a single session, a length for each when the week holds more — a usual session and a
 * three-hour exam (18 Nov 2026) — or back to the usual length. Each session can be ticked as an
 * exam there too (26 Nov 2026).
 */
function WeekLength({
  component,
  week,
  lengths,
  usual,
  period = "",
  own,
  exams,
  onChange,
}: {
  /** The row's words: "CM", "CM part 2". */
  component: string;
  week: number;
  /** Each session's length this week, as it stands. */
  lengths: number[];
  /** A session's usual length this week: shorter in a period that shortens it. */
  usual: number;
  /** The period that shortens this week's sessions, "Ramadan"; "" for none. */
  period?: string;
  own: boolean;
  /** The week's exams, each its place among the sessions from 1. */
  exams: number[];
  /** Each session's length in hours, or null for the usual one; and which sessions are exams. */
  onChange: (hours: number[] | null, exams: number[]) => void;
}) {
  const count = lengths.length;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<string[]>(() => lengths.map(figure));
  const [ticked, setTicked] = useState<boolean[]>(() => lengths.map((_, index) => exams.includes(index + 1)));
  const [problem, setProblem] = useState("");
  const openChange = (next: boolean) => {
    if (next) {
      setTyped(lengths.map(figure));
      setTicked(lengths.map((_, index) => exams.includes(index + 1)));
      setProblem("");
    }
    setOpen(next);
  };
  const places = () => ticked.flatMap((on, index) => (on ? [index + 1] : []));
  const done = (event: FormEvent) => {
    event.preventDefault();
    const hours = typed.map((one) => Number(one.trim().replace(",", ".")));
    if (typed.some((one) => !one.trim()) || hours.some((one) => !(one > 0 && one <= LONGEST_SESSION))) {
      setProblem(`A session lasts between 0 and ${LONGEST_SESSION} hours, like 3 or 1.5.`);
      return;
    }
    onChange(
      hours.map((one) => Math.round(one * 100) / 100),
      places(),
    );
    setOpen(false);
  };
  const total = lengths.reduce((sum, one) => sum + one, 0);
  const exam = exams.length > 0;
  return (
    <Popover.Root open={open} onOpenChange={openChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Length of the ${component} session${count === 1 ? "" : "s"} in week ${week}: ${sessionsWords(lengths)}${exam ? ", with an exam" : ""}`}
          title="Change how long this week's sessions last, or mark one as an exam"
          className={`mx-auto mt-0.5 block h-3.5 whitespace-nowrap rounded px-0.5 text-[10px] leading-3 tabular-nums underline decoration-dotted underline-offset-2 hover:bg-[#eef4fa] ${
            own ? "font-bold text-[#8a6116]" : exam ? "font-semibold text-[#53389e]" : "text-[#667085] hover:text-[#1f4e79]"
          }`}
        >
          {figure(total)} h
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          sideOffset={6}
          collisionPadding={12}
          aria-label={`${component} sessions in week ${week}`}
          className="z-[100] isolate w-72 rounded-lg border border-[#d9dee7] bg-white p-3 opacity-100 shadow-lg outline-none"
        >
          <form onSubmit={done}>
            <p className="text-sm font-semibold text-[#171717]">
              {component} · week {week}
              <span className="font-normal text-[#667085]">
                {" "}
                · {count} session{count === 1 ? "" : "s"}
              </span>
            </p>
            <div className="mt-2 grid gap-1.5">
              {typed.map((value, index) => (
                <div key={index} className="flex items-center justify-between gap-2 text-sm text-[#344054]">
                  <label className="flex flex-1 items-center justify-between gap-2">
                    {count === 1 ? "The session lasts" : `Session ${index + 1} lasts`}
                    <span className="flex items-center gap-1.5">
                      <input
                        aria-label={count === 1 ? `Hours the ${component} session lasts in week ${week}` : `Hours ${component} session ${index + 1} lasts in week ${week}`}
                        inputMode="decimal"
                        autoFocus={index === 0}
                        value={value}
                        onFocus={(event) => event.target.select()}
                        onChange={(event) => setTyped((current) => current.map((one, at) => (at === index ? event.target.value : one)))}
                        className="w-16 rounded-md border border-[#b7bec8] px-2 py-1 text-sm tabular-nums"
                      />
                      h
                    </span>
                  </label>
                  {/* An exam is one of the week's sessions: it counts in its kind's hours and keeps its groups. */}
                  <label className={`flex items-center gap-1 rounded px-1 text-xs font-semibold ${ticked[index] ? "bg-[#f4f0fd] text-[#53389e]" : "text-[#475467]"}`}>
                    <input
                      type="checkbox"
                      aria-label={count === 1 ? `The ${component} session in week ${week} is an exam` : `${component} session ${index + 1} in week ${week} is an exam`}
                      checked={ticked[index] ?? false}
                      onChange={(event) => setTicked((current) => current.map((one, at) => (at === index ? event.target.checked : one)))}
                      className="h-3.5 w-3.5 accent-[#6941c6]"
                    />
                    Exam
                  </label>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-[#667085]">
              {period ? `${period}: ${figure(usual)} h each this week. ` : `Usually ${figure(usual)} h each. `}
              An exam counts in the {component.split(" ")[0]} hours, sat in its usual groups.
            </p>
            {problem ? (
              <p role="alert" className="mt-1 text-xs text-[#a6292f]">
                {problem}
              </p>
            ) : null}
            <div className="mt-3 flex items-center justify-between gap-2">
              {own ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange(null, places());
                    setOpen(false);
                  }}
                  className="text-xs font-semibold text-[#1f4e79] underline"
                >
                  Back to {figure(usual)} h{count > 1 ? " each" : ""}
                </button>
              ) : (
                <span />
              )}
              <button type="submit" className="rounded-md bg-[#1f4e79] px-3 py-1.5 text-sm font-semibold text-white">
                Done
              </button>
            </div>
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * A row's name at the start of the grid: the component's badge and words, or for a part of
 * groups taught in parts (25 Nov 2026) "part 2" and who teaches it.
 */
function RowName({ row }: { row: PlanRow }) {
  // Its groups first where the parts don't share them (a group taught in one stretch follows one part).
  const who = [row.groups?.join(", "), row.teachers.join(", ")].filter(Boolean).join(" · ");
  return (
    <>
      <span className="flex items-baseline gap-2">
        <span className="rounded bg-[#e8edf3] px-1.5 text-xs font-bold text-[#1f4e79]">{row.component}</span>
        <span className="text-xs text-[#475467]">
          {row.part ? `Part ${row.part}` : COMPONENT_WORDS[row.component].replace(` (${row.component})`, "")}
        </span>
      </span>
      {row.part && who ? (
        <span className="mt-0.5 block truncate text-[11px] text-[#667085]" title={who}>
          {who}
        </span>
      ) : null}
    </>
  );
}

/** "1h30 → 1h15, 3h → 2h30": a period's cuts, as the week's hover says them; the lengths in hours. */
function cutsWords(cuts: { length: number; cut: number }[]): string {
  const clock = (hours: number) => {
    const minutes = Math.round(hours * 60);
    const whole = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return whole ? `${whole}h${rest ? String(rest).padStart(2, "0") : ""}` : `${rest} min`;
  };
  return cuts.map((each) => `${clock(each.length)} → ${clock(each.length - each.cut)}`).join(", ");
}
