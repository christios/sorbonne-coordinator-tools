import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronRight, ChevronUp, Copy, Plus, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DateField } from "@/components/DateField";
import { PeriodMark } from "@/components/PeriodMark";
import { PERIOD_ICONS } from "@/components/periodIcons";
import { SelectMenu } from "@/components/SelectMenu";
import { TimeField } from "@/components/TimeField";
import { fetchCoursePlans } from "@/services/coursePlans";
import { cycleLabel, opensOnFor, periodContaining, periodLabel, PERIOD_OPENS_ON } from "@/services/payPeriods";
import { fetchSemesterShortNames, setSemesterShortName } from "@/services/portalLists";
import { WEEKDAY_NAMES, type Period, type PeriodCohort, type Plan, type PlanSettings, type ShorterSession } from "@/services/semesterPlans";
import {
  breaksOutside,
  daysWords,
  holidayDays,
  holidayRanges,
  lengthsInUse,
  mondayOfDay,
  periodDates,
  rangeDays,
  rangeProblem,
  rulesShort,
  semesterWeeks,
  semesterWords,
  shorterProblem,
  shorterToStart,
  SHORTEST_SHORTENED,
  toggleBreak,
  type HolidayRange,
  type LengthInUse,
} from "@/services/semesterSettings";
import { useLeaveGuard } from "@/services/leaveGuard";
import { ALL_COHORTS } from "@/services/studentDatabase";
import { isoPlus, lengthWords } from "@/services/teacherWishes";
import { fetchPayCycles, setPayCycle } from "@/services/teachers";
import { formatDayAndMonth } from "@/services/weekSchedule";

/*
 * The Semester plan's settings as a page of their own (27 Nov 2026), in place of the dialog they
 * were: the user asked for a page with Back, holidays of several days, weeks without classes
 * picked as weeks, and the periods for everybody compact and folding, "as I will be adding
 * plenty". What is stored is unchanged.
 */

const INPUT =
  "w-full rounded-md border border-[#d0d5dd] bg-white px-3 py-2 text-sm text-[#171717] focus:border-[#1f4e79] focus:outline-none";
const PRIMARY =
  "rounded-md bg-[#1f4e79] px-3 py-2 text-sm font-semibold text-white hover:bg-[#183f63] disabled:bg-[#9ba8b5]";
const SECONDARY =
  "rounded-md border border-[#b7bec8] bg-white px-3 py-2 text-sm font-semibold text-[#344054] hover:bg-[#f8fafc]";
const ADD = "inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[#1f4e79] hover:underline";
const ICON_BUTTON = "rounded-md p-1.5 text-[#667085] hover:bg-[#f2f4f7] hover:text-[#344054]";
const REMOVE = "rounded-md p-1.5 text-[#a6292f] hover:bg-[#fdf3f3]";

/** Every day a pay period may open on. Later than the 28th and February would have none. */
const PAY_DAYS = Array.from({ length: 28 }, (_, at) => at + 1);

/** A new period: the working week, its day ending at three in the afternoon, as in Ramadan. */
const NEW_PERIOD: Period = { label: "", from: "", to: "", days: [1, 2, 3, 4, 5], endsBy: "15:00", longest: null, blockFrom: "", blockTo: "", dailyMax: null };

/** Lengths to choose from, every quarter of an hour: for the longest class, and a teacher's day. */
const lengths = (from: number, to: number) =>
  Array.from({ length: (to - from) / 15 + 1 }, (_, at) => from + at * 15).map((minutes) => ({
    value: String(minutes),
    label: lengthWords(minutes),
  }));
const LONGEST_CLASS = lengths(30, 240);
const TEACHER_DAY = lengths(60, 600);

/** A period's four rules, each ticked on with the value it starts at. */
const RULES: { rule: "endsBy" | "longest" | "block" | "dailyMax"; label: string; on: Partial<Period>; off: Partial<Period> }[] = [
  { rule: "endsBy", label: "Day ends by", on: { endsBy: "15:00" }, off: { endsBy: "" } },
  { rule: "longest", label: "Longest class", on: { longest: 90 }, off: { longest: null } },
  { rule: "block", label: "No classes between", on: { blockFrom: "12:15", blockTo: "12:45" }, off: { blockFrom: "", blockTo: "" } },
  { rule: "dailyMax", label: "Most hours a day for a teacher", on: { dailyMax: 240 }, off: { dailyMax: null } },
];
const ruleOn = (period: Period, rule: (typeof RULES)[number]["rule"]) =>
  rule === "endsBy"
    ? Boolean(period.endsBy)
    : rule === "longest"
      ? Boolean(period.longest)
      : rule === "block"
        ? Boolean(period.blockFrom || period.blockTo)
        : Boolean(period.dailyMax);

function periodProblem(period: Period): string {
  if (!period.label.trim()) return "Give it a name.";
  if (!period.from || !period.to) return "Give it a first and a last day.";
  if (period.to < period.from) return "Its last day comes before its first.";
  if (!period.days.length) return "Choose at least one day.";
  // Shorter sessions are a rule too: ticked, they are an array, even an empty one.
  if (!RULES.some((each) => ruleOn(period, each.rule)) && period.shorter === undefined) return "Tick at least one rule.";
  if (period.shorter !== undefined) {
    const problem = shorterProblem(period.shorter);
    if (problem) return problem;
  }
  if (ruleOn(period, "block") && !(period.blockFrom && period.blockTo && period.blockFrom < period.blockTo)) {
    return "Its hours with no classes end after they start.";
  }
  return "";
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1">
      <span className="text-sm font-medium text-[#344054]">{label}</span>
      {children}
      {hint ? <span className="text-xs text-[#667085]">{hint}</span> : null}
    </label>
  );
}

function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid content-start gap-3 rounded-lg border border-[#e4e8ef] bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold text-[#171717]">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A period being edited, with a key of its own so folding and removing follow it, not its place. */
type Held = { key: number; period: Period };
let nextKey = 1;
const held = (period: Period): Held => ({ key: nextKey++, period });

/** The semester being planned: its name, Week 1, how many teaching weeks, its breaks, holidays and periods. */
export function PlanSettingsPage({
  plan,
  busy,
  error,
  onSave,
  onBack,
}: {
  plan: Plan;
  busy: boolean;
  error: string;
  onSave: (settings: PlanSettings) => void;
  onBack: () => void;
}) {
  const headingId = useId();
  // Periods by their first day when the page opens, so a long list reads in order.
  const startPeriods = useMemo(
    () => [...(plan.periods ?? [])].sort((a, b) => (a.from || "9999").localeCompare(b.from || "9999")),
    [plan.periods],
  );
  const [name, setName] = useState(plan.name);
  const [weekOne, setWeekOne] = useState(plan.weekOne);
  const [weeks, setWeeks] = useState(plan.weeks);
  const [without, setWithout] = useState(plan.without);
  const [holidays, setHolidays] = useState<HolidayRange[]>(() => holidayRanges(plan.holidays));
  const [periods, setPeriods] = useState<Held[]>(() => startPeriods.map(held));
  const [requisitionFrom, setRequisitionFrom] = useState(plan.requisitionFrom ?? "");
  const [requisitionTo, setRequisitionTo] = useState(plan.requisitionTo ?? "");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState("");

  // The plan's short name and its pay periods' first day, saved with the rest.
  const client = useQueryClient();
  const shortNames = useQuery({ queryKey: ["semester-short-names"], queryFn: fetchSemesterShortNames, retry: false });
  const semesterId = `plan:${plan.termCode}`;
  const savedShort = shortNames.data?.[semesterId] ?? "";
  const [short, setShort] = useState(savedShort);
  useEffect(() => setShort(savedShort), [savedShort]);
  const cycles = useQuery({ queryKey: ["pay-cycles"], queryFn: fetchPayCycles, retry: false });
  const savedPayDay = opensOnFor(cycles.data?.cycles ?? {}, semesterId, cycles.data?.default ?? PERIOD_OPENS_ON);
  const [payDay, setPayDay] = useState(savedPayDay);
  useEffect(() => setPayDay(savedPayDay), [savedPayDay]);

  const settings: PlanSettings = {
    name,
    weekOne,
    weeks,
    without,
    holidays: holidayDays(holidays),
    periods: periods.map((each) => each.period),
    requisitionFrom,
    requisitionTo,
  };
  const dirty =
    JSON.stringify(settings) !==
      JSON.stringify({
        name: plan.name,
        weekOne: plan.weekOne,
        weeks: plan.weeks,
        without: plan.without,
        holidays: holidayDays(holidayRanges(plan.holidays)),
        periods: startPeriods,
        requisitionFrom: plan.requisitionFrom ?? "",
        requisitionTo: plan.requisitionTo ?? "",
      }) ||
    short.trim() !== savedShort ||
    payDay !== savedPayDay;

  // What stands in the way of saving, the first of it said beside Save.
  const problems = [
    !weekOne ? "Set Week 1." : "",
    weeks < 1 ? "Say how many teaching weeks it has." : "",
    Boolean(requisitionFrom) !== Boolean(requisitionTo) ? "Give the requisition period both its first and its last day." : "",
    requisitionFrom && requisitionTo && requisitionTo < requisitionFrom ? "The requisition period ends before it starts." : "",
    ...holidays.map((range, index) => {
      const problem = rangeProblem(range);
      return problem ? `Holiday ${range.label || index + 1}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}` : "";
    }),
    ...periods.map(({ period }, index) => {
      const problem = periodProblem(period);
      return problem ? `${period.label || `Period ${index + 1}`}: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}` : "";
    }),
  ].filter(Boolean);
  const ready = problems.length === 0;

  const save = () => {
    if (short.trim() !== savedShort) {
      void setSemesterShortName(semesterId, short.trim()).then(() => client.invalidateQueries({ queryKey: ["semester-short-names"] }));
    }
    if (payDay !== savedPayDay) {
      void setPayCycle(semesterId, payDay).then(() => client.invalidateQueries({ queryKey: ["pay-cycles"] }));
    }
    onSave(settings);
  };
  /*
   * Work not saved is never dropped without asking (user, 8 Dec 2026): Back, the sidebar, All
   * apps and closing the tab all stop at "Discard your changes?" while something changed.
   * What was asked for waits here until the answer.
   */
  const [pending, setPending] = useState<(() => void) | null>(null);
  const ask = useCallback((proceed: () => void) => setPending(() => proceed), []);
  useLeaveGuard(dirty, ask);
  const back = () => (dirty ? ask(onBack) : onBack());

  const theWeeks = semesterWeeks(weekOne, weeks, without);
  const outside = breaksOutside(weekOne, weeks, without);
  const allDays = holidayDays(holidays);
  const holidayIn = (monday: string) => allDays.filter((day) => day.date >= monday && day.date <= isoPlus(monday, 6));
  const periodsIn = (monday: string) =>
    periods.filter(({ period }) => period.from && period.to && period.from <= isoPlus(monday, 6) && period.to >= monday);
  const holidayNote = (range: HolidayRange) => {
    if (!range.from || !theWeeks.length) return "";
    const first = theWeeks[0].monday;
    const last = isoPlus(theWeeks[theWeeks.length - 1].monday, 6);
    if ((range.to || range.from) < first || range.from > last) return "Outside the semester's weeks: it takes no class away.";
    const breaks = new Set(theWeeks.filter((week) => week.number === null).map((week) => week.monday));
    const inBreak = holidayDays([range]).every((day) => breaks.has(mondayOfDay(day.date)));
    return inBreak ? "Falls in a break: it takes no class away." : "";
  };

  const setPeriod = (key: number, patch: Partial<Period>) =>
    setPeriods((current) => current.map((each) => (each.key === key ? { ...each, period: { ...each.period, ...patch } } : each)));
  const fold = (key: number, to?: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (to ?? !next.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });
  const addPeriod = (from: Period = NEW_PERIOD, copy = false) => {
    const fresh = held({ ...from, label: copy ? `${from.label} (copy)` : from.label, days: [...from.days] });
    setPeriods((current) => [...current, fresh]);
    fold(fresh.key, true);
  };
  const shown = search.trim()
    ? periods.filter(({ period }) => period.label.toLowerCase().includes(search.trim().toLowerCase()))
    : periods;

  /*
   * The teachers a period may be not for: everyone teaching a class of this semester, with
   * what they teach to tell them apart ("SCEN-101"), and anyone a period already names who no
   * longer does, so they can still be taken off.
   */
  const teacherOptions = useMemo(() => {
    const courses = new Map<string, { name: string; codes: Set<string> }>();
    // A plan read in full has its classes; anything less (a count), none to pick from.
    for (const section of Array.isArray(plan.sections) ? plan.sections : []) {
      if (!section.teacherId || !section.teacherName.trim()) continue;
      const held = courses.get(section.teacherId) ?? { name: section.teacherName.trim(), codes: new Set<string>() };
      if (section.courseCode) held.codes.add(section.courseCode);
      courses.set(section.teacherId, held);
    }
    for (const { period } of periods) {
      for (const teacher of period.notFor ?? []) {
        if (teacher.id && !courses.has(teacher.id)) courses.set(teacher.id, { name: teacher.name, codes: new Set() });
      }
    }
    return [...courses.entries()]
      .map(([id, { name, codes }]) => {
        const taught = [...codes].sort().join(", ");
        // Found by what they teach too: "SCEN-101" lists the French teachers.
        return { value: id, label: name, detail: taught || "No class this semester", searchText: taught };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [plan.sections, periods]);
  const namesById = new Map(teacherOptions.map((option) => [option.value, option.label]));
  // The session lengths the semester's classes have, for a period's shorter sessions to list (7 Dec 2026).
  const coursePlans = useQuery({ queryKey: ["course-plans", plan.termCode], queryFn: () => fetchCoursePlans(plan.termCode), retry: false });
  const inUse = useMemo(
    () => lengthsInUse(Array.isArray(plan.sections) ? plan.sections : [], coursePlans.data?.courses ?? []),
    [plan.sections, coursePlans.data],
  );
  /*
   * The cohorts with classes this semester, for whom a period's shorter sessions needn't be made up
   * (Foundation Year, 9 Dec 2026): from the plan's classes and the course plans, and any a period
   * names already. "All cohorts" (the languages) is everybody's, so not one to choose.
   */
  const cohortOptions = useMemo(() => {
    const found = new Map<string, string>();
    for (const section of Array.isArray(plan.sections) ? plan.sections : []) {
      for (const place of section.places ?? []) if (place.cohortId && place.cohort) found.set(place.cohortId, place.cohort);
    }
    for (const course of coursePlans.data?.courses ?? []) for (const cohort of course.cohorts ?? []) found.set(cohort.id, cohort.name);
    for (const { period } of periods) for (const cohort of period.noMakeUp ?? []) if (!found.has(cohort.id)) found.set(cohort.id, cohort.name);
    found.delete(ALL_COHORTS);
    return [...found.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [plan.sections, coursePlans.data, periods]);
  const setNotFor = (key: number, joined: string) => {
    const ids = joined.split("\n").filter(Boolean);
    const notFor = ids.map((id) => ({ id, name: namesById.get(id) ?? id }));
    // None left: the period is for everybody again, and reads as it did before.
    setPeriod(key, { notFor: notFor.length ? notFor : undefined });
  };

  return (
    <section aria-labelledby={headingId} className="rounded-lg border border-[#d9dee7] bg-[#f8fafc]">
      {/* The page's bar: back to the list, what this is, and Save — kept in sight while scrolling. */}
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-lg border-b border-[#e4e8ef] bg-white px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={back} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-semibold text-[#1f4e79] hover:bg-[#f2f7fb]">
            <ArrowLeft size={16} aria-hidden="true" /> Semesters
          </button>
          <div className="min-w-0">
            <h2 id={headingId} className="text-base font-semibold text-[#171717]">
              Semester settings
            </h2>
            <p className="truncate text-xs text-[#667085]">{plan.name || plan.termCode}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!ready ? (
            <span role="status" className="max-w-[22rem] truncate text-xs font-medium text-[#a6292f]" title={problems.join("\n")}>
              {problems[0]}
              {problems.length > 1 ? ` (+${problems.length - 1} more)` : ""}
            </span>
          ) : dirty ? (
            <span role="status" className="rounded-full bg-[#fdf6e3] px-2 py-0.5 text-xs font-semibold text-[#8a6116]">
              Not saved yet
            </span>
          ) : null}
          <button type="button" onClick={back} className={SECONDARY}>
            Cancel
          </button>
          <button type="button" disabled={!ready || busy || !dirty} onClick={save} className={PRIMARY}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </header>

      {error ? (
        <p role="alert" className="mx-5 mt-4 rounded-md border border-[#e5b7b9] bg-[#fdf3f3] px-3 py-2 text-sm text-[#a6292f]">
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="grid content-start gap-4">
          <Card title="Name">
            <div className="grid grid-cols-[1fr_auto] gap-3">
              <Field label="Name">
                <input value={name} onChange={(event) => setName(event.target.value)} className={INPUT} />
              </Field>
              {/* What the menus call it, in front of its name: S2. */}
              <Field label="Short name">
                <input value={short} maxLength={12} placeholder="S2" onChange={(event) => setShort(event.target.value)} className={`${INPUT} w-24`} />
              </Field>
            </div>
          </Card>

          <Card title="Weeks and breaks">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DateField label="Week 1" value={weekOne} onChange={setWeekOne} required />
              <Field label="Teaching weeks" hint="Breaks not counted">
                <input
                  inputMode="numeric"
                  value={weeks || ""}
                  onChange={(event) => setWeeks(Math.min(30, Number(event.target.value.replace(/\D/g, "")) || 0))}
                  className={INPUT}
                />
              </Field>
            </div>
            <p className="rounded-md bg-[#f2f7fb] px-3 py-2 text-sm font-medium text-[#1f4e79]">{semesterWords(weekOne, weeks, without)}</p>
            {theWeeks.length ? (
              <div className="grid gap-2">
                <span className="text-xs text-[#667085]">
                  Weeks without classes: press a week to make it a break, press a break to teach that week again. The weeks after
                  it move a week on.
                </span>
                <div role="group" aria-label="The semester's weeks" className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-1.5">
                  {theWeeks.map((week) => {
                    const isBreak = week.number === null;
                    const off = holidayIn(week.monday);
                    const inPeriods = periodsIn(week.monday);
                    const date = formatDayAndMonth(week.monday);
                    const marks = [
                      ...off.map((day) => `${formatDayAndMonth(day.date)} ${day.label}`.trim()),
                      ...inPeriods.map(({ period }) => period.label),
                    ];
                    return (
                      <button
                        key={week.monday}
                        type="button"
                        disabled={week.number === 1}
                        aria-pressed={isBreak}
                        aria-label={isBreak ? `Break, week of ${date}: teach this week again` : `Week ${week.number}, ${date}${week.number === 1 ? "" : ": make it a break"}`}
                        title={marks.join("\n") || undefined}
                        onClick={() => setWithout(toggleBreak(without, week.monday))}
                        className={`relative grid rounded-md border px-1.5 py-1 text-left leading-tight ${
                          isBreak
                            ? "border-dashed border-[#98a2b3] bg-[#eef0f3] text-[#667085] hover:bg-[#e4e7ec]"
                            : week.number === 1
                              ? "cursor-default border-[#1f4e79] bg-[#f2f7fb] text-[#1f4e79]"
                              : "border-[#d9dee7] bg-white text-[#171717] hover:border-[#1f4e79] hover:bg-[#f8fafc]"
                        }`}
                      >
                        <span className="text-xs font-semibold">{isBreak ? "Break" : `Week ${week.number}`}</span>
                        <span className="text-[11px] text-[#667085]">{date}</span>
                        <span className="absolute right-1 top-1 flex gap-0.5" aria-hidden="true">
                          {off.length ? <span className="h-1.5 w-1.5 rounded-full bg-[#dc6803]" /> : null}
                          {inPeriods.length ? <span className="h-1.5 w-1.5 rounded-full bg-[#7a5af8]" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <span className="flex flex-wrap gap-3 text-[11px] text-[#667085]">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#dc6803]" /> a holiday that week
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#7a5af8]" /> a period for everybody that week
                  </span>
                </span>
                {outside.map((monday) => (
                  <span key={monday} className="flex items-center gap-2 text-xs text-[#b54708]">
                    A break on the week of {formatDayAndMonth(monday)} {monday.slice(0, 4)} is outside these weeks.
                    <button type="button" onClick={() => setWithout(toggleBreak(without, monday))} className="font-semibold underline">
                      Remove it
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </Card>

          <Card
            title="Holidays"
            aside={<span className="text-xs text-[#667085]">{holidays.length ? `${holidays.length} · ${allDays.length} day${allDays.length === 1 ? "" : "s"}` : ""}</span>}
          >
            {holidays.map((range, index) => {
              const problem = rangeProblem(range);
              const days = rangeDays({ from: range.from, to: range.to || range.from });
              const note = problem || holidayNote(range);
              const setRange = (patch: Partial<HolidayRange>) =>
                setHolidays((current) => current.map((each, at) => (at === index ? { ...each, ...patch } : each)));
              return (
                <div key={index} className="grid gap-1 border-b border-[#f2f4f7] pb-2 last:border-b-0 last:pb-0">
                  <div className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,9.5rem)_minmax(0,1fr)_auto] items-end gap-2">
                    <DateField label="First day" value={range.from} onChange={(from) => setRange({ from, to: !range.to || range.to < from ? from : range.to })} />
                    <DateField label="Last day" value={range.to} onChange={(to) => setRange({ to })} />
                    <Field label="Name">
                      <input value={range.label} onChange={(event) => setRange({ label: event.target.value })} placeholder="Eid al-Fitr" className={INPUT} />
                    </Field>
                    <button
                      type="button"
                      aria-label={`Remove holiday ${range.label || index + 1}`}
                      onClick={() => setHolidays((current) => current.filter((_, at) => at !== index))}
                      className={`${REMOVE} mb-1.5`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <span className={`text-xs ${problem ? "text-[#a6292f]" : "text-[#667085]"}`}>
                    {problem ? problem : `${days} day${days === 1 ? "" : "s"}`}
                    {!problem && note ? ` · ${note}` : ""}
                  </span>
                </div>
              );
            })}
            <button type="button" onClick={() => setHolidays((current) => [...current, { from: "", to: "", label: "" }])} className={ADD}>
              <Plus size={15} /> Add a holiday
            </button>
            <span className="text-xs text-[#667085]">
              A holiday may last several days: give its first and last day. A class that falls on one is not held; the plan lists what
              each holiday takes away.
            </span>
          </Card>

          <Card title="Pay periods">
            <div className="w-56">
              <SelectMenu
                label="Pay periods"
                value={String(payDay)}
                onChange={(chosen) => setPayDay(Number(chosen))}
                disabled={cycles.isLoading}
                options={PAY_DAYS.map((day) => ({ value: String(day), label: `Opens ${cycleLabel(day)}` }))}
              />
            </div>
            <span className="text-xs text-[#667085]">What a part-time claim covers: now {periodLabel(periodContaining(new Date(), payDay))}.</span>
          </Card>

          <Card title="Requisition period">
            <div className="grid gap-3 sm:grid-cols-2">
              <DateField
                label="From"
                value={requisitionFrom}
                onChange={(from) => {
                  setRequisitionFrom(from);
                  if (from && (!requisitionTo || requisitionTo < from)) setRequisitionTo(from);
                }}
              />
              <DateField label="To" value={requisitionTo} onChange={setRequisitionTo} />
            </div>
            <span className="text-xs text-[#667085]">
              The contract dates of the part-time teachers' requisitions drafted for this semester on Part-time Teachers.
            </span>
          </Card>
        </div>

        <Card
          title="Periods for everybody"
          aside={
            periods.length ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#667085]">{periods.length}</span>
                <button type="button" onClick={() => setOpen(new Set())} className="font-semibold text-[#1f4e79] hover:underline">
                  Fold all
                </button>
              </div>
            ) : null
          }
        >
          <span className="text-xs text-[#667085]">
            Ramadan, an exam week: rules for everyone, or everyone but the teachers you name, checked for the classes inside the
            period. The hours with no classes and the hours after the day ends are shaded on the plan; a class that breaks any rule
            is flagged. A period can also make its sessions shorter.
          </span>
          {periods.length > 6 ? (
            <label className="relative block">
              <span className="sr-only">Search periods</span>
              <Search size={14} className="absolute left-2.5 top-2.5 text-[#98a2b3]" aria-hidden="true" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search periods" className={`${INPUT} py-1.5 pl-8`} />
            </label>
          ) : null}
          <ul className="grid divide-y divide-[#eef0f3] rounded-md border border-[#e4e8ef]">
            {shown.map(({ key, period }) => {
              const problem = periodProblem(period);
              const isOpen = open.has(key);
              const title = period.label || "New period";
              return (
                <li key={key} className={isOpen ? "bg-[#fcfdfe]" : ""}>
                  {/* One line a period: its name, dates, days and rules; pressed, it opens to be edited. */}
                  <div className="flex items-center gap-1 px-2 py-1.5">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "Fold" : "Edit"} ${title}`}
                      onClick={() => fold(key)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-[#f2f4f7]"
                    >
                      {isOpen ? <ChevronDown size={15} className="shrink-0 text-[#667085]" /> : <ChevronRight size={15} className="shrink-0 text-[#667085]" />}
                      {/* The icon its shorter sessions are marked with on the plan. */}
                      {period.shorter?.length ? <PeriodMark name={period.icon} size={14} className="shrink-0 text-[#1f6f62]" /> : null}
                      <span className="shrink-0 text-sm font-semibold text-[#171717]">{title}</span>
                      <span className="shrink-0 text-xs text-[#475467]">{periodDates(period)}</span>
                      <span className="shrink-0 text-xs text-[#98a2b3]">{period.days.length ? daysWords(period.days) : ""}</span>
                      <span className={`min-w-0 truncate text-xs ${problem ? "font-medium text-[#a6292f]" : "text-[#667085]"}`}>
                        {problem || rulesShort(period)}
                      </span>
                    </button>
                    <button type="button" aria-label={`Copy ${title}`} title="Copy it, to make another like it" onClick={() => addPeriod(period, true)} className={ICON_BUTTON}>
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${period.label || "period"}`}
                      onClick={() => setPeriods((current) => current.filter((each) => each.key !== key))}
                      className={REMOVE}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  {isOpen ? (
                    <fieldset className="grid gap-3 border-t border-[#eef0f3] px-3 pb-3 pt-2">
                      <legend className="sr-only">{title}</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem]">
                        <Field label="Name">
                          <input value={period.label} onChange={(event) => setPeriod(key, { label: event.target.value })} placeholder="Ramadan" className={INPUT} />
                        </Field>
                        <DateField label="From" value={period.from} onChange={(from) => setPeriod(key, { from, to: !period.to || period.to < from ? from : period.to })} />
                        <DateField label="To" value={period.to} onChange={(to) => setPeriod(key, { to })} />
                      </div>
                      <div role="group" aria-label="Days it covers" className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-sm font-medium text-[#344054]">On</span>
                        {WEEKDAY_NAMES.map((dayName, at) => {
                          const day = at + 1;
                          const on = period.days.includes(day);
                          return (
                            <button
                              key={day}
                              type="button"
                              aria-pressed={on}
                              aria-label={dayName}
                              onClick={() =>
                                setPeriod(key, { days: on ? period.days.filter((each) => each !== day) : [...period.days, day].sort((a, b) => a - b) })
                              }
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                on ? "border-[#1f4e79] bg-[#1f4e79] text-white" : "border-[#d9dee7] bg-white text-[#344054] hover:bg-[#f8fafc]"
                              }`}
                            >
                              {dayName.slice(0, 3)}
                            </button>
                          );
                        })}
                      </div>
                      {/* Its rules: any of the four, each ticked on and given its value, two to a row. */}
                      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Its rules">
                        {RULES.map((each) => {
                          const on = ruleOn(period, each.rule);
                          return (
                            <div key={each.rule} className="grid content-start gap-1.5 rounded-md border border-[#eef0f3] p-2">
                              <label className="inline-flex items-center gap-2 text-sm text-[#344054]">
                                <input
                                  type="checkbox"
                                  checked={on}
                                  onChange={(event) => setPeriod(key, event.target.checked ? each.on : each.off)}
                                  className="h-4 w-4 accent-[#1f4e79]"
                                />
                                {each.label}
                              </label>
                              {!on ? null : each.rule === "endsBy" ? (
                                <TimeField label="Ends by" value={period.endsBy ?? ""} onChange={(endsBy) => setPeriod(key, { endsBy })} />
                              ) : each.rule === "longest" ? (
                                <SelectMenu label="Longest class" value={String(period.longest ?? "")} onChange={(value) => setPeriod(key, { longest: Number(value) })} options={LONGEST_CLASS} />
                              ) : each.rule === "block" ? (
                                <div className="grid grid-cols-2 gap-2">
                                  <TimeField label="From" value={period.blockFrom} onChange={(blockFrom) => setPeriod(key, { blockFrom })} />
                                  <TimeField label="Until" value={period.blockTo} onChange={(blockTo) => setPeriod(key, { blockTo })} />
                                </div>
                              ) : (
                                <SelectMenu
                                  label="Most hours a day for a teacher"
                                  value={String(period.dailyMax ?? "")}
                                  onChange={(value) => setPeriod(key, { dailyMax: Number(value) })}
                                  options={TEACHER_DAY}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <ShorterSessions
                        shorter={period.shorter}
                        icon={period.icon}
                        inUse={inUse}
                        notFor={Boolean(period.notFor?.length)}
                        cohorts={cohortOptions}
                        noMakeUp={period.noMakeUp}
                        // Unticked, the rule goes with whom it needn't be made up for.
                        onChange={(shorter) => setPeriod(key, shorter === undefined ? { shorter, noMakeUp: undefined } : { shorter })}
                        onNoMakeUp={(noMakeUp) => setPeriod(key, { noMakeUp: noMakeUp.length ? noMakeUp : undefined })}
                        // The clock is the icon by default: kept as none, so a period reads as it did.
                        onIcon={(icon) => setPeriod(key, { icon: icon === "clock" ? undefined : icon })}
                      />
                      {/* Whom it leaves out: the French teachers whose groups meet during the department meeting. */}
                      {/*
                        * The picker says how many; the names wrap under it, each with its own ×, so a
                        * long list (twelve French teachers) reads in full and never pushes the page
                        * wider (8 Dec 2026).
                        */}
                      <div className="grid min-w-0 grid-cols-1 gap-1.5">
                        <span className="text-sm font-medium text-[#344054]">Not for these teachers</span>
                        <div className="min-w-0 sm:max-w-md">
                          <SelectMenu
                            label="Not for these teachers"
                            value={(period.notFor ?? []).map((teacher) => teacher.id).join("\n")}
                            onChange={(joined) => setNotFor(key, joined)}
                            options={teacherOptions}
                            multiple
                            searchable
                            showSelection={false}
                            itemNoun="teacher"
                            searchPlaceholder="Search teachers or a course, such as SCEN-101"
                            placeholder={
                              period.notFor?.length
                                ? `${period.notFor.length} teacher${period.notFor.length === 1 ? "" : "s"} · add or take off`
                                : "Everybody · choose who it is not for"
                            }
                          />
                        </div>
                        {period.notFor?.length ? (
                          <ul className="flex flex-wrap gap-1.5" aria-label={`Not for, in ${title}`}>
                            {period.notFor.map((teacher) => (
                              <li
                                key={teacher.id || teacher.name}
                                className="inline-flex max-w-full items-center gap-1 rounded-full bg-[#e8edf3] py-0.5 pl-2 pr-1 text-xs font-semibold text-[#1f4e79]"
                              >
                                <span className="truncate">{teacher.name}</span>
                                <button
                                  type="button"
                                  aria-label={`Take ${teacher.name} off`}
                                  onClick={() =>
                                    setNotFor(
                                      key,
                                      (period.notFor ?? [])
                                        .filter((each) => each !== teacher)
                                        .map((each) => each.id)
                                        .join("\n"),
                                    )
                                  }
                                  className="rounded-full p-0.5 text-[#5b7a9a] hover:bg-white hover:text-[#a6292f]"
                                >
                                  <X size={11} aria-hidden="true" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        <span className="text-xs text-[#667085]">Their classes aren't checked against this period, and it isn't shaded on their week.</span>
                      </div>
                      {problem ? <p className="text-xs text-[#a6292f]">{problem}</p> : null}
                      {/* Folds the period; nothing is saved until Save, which the bar above says. */}
                      <button
                        type="button"
                        onClick={() => fold(key, false)}
                        className="inline-flex w-fit items-center gap-1 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc]"
                      >
                        <ChevronUp size={13} aria-hidden="true" /> Done
                      </button>
                    </fieldset>
                  ) : null}
                </li>
              );
            })}
            {!shown.length ? <li className="px-3 py-3 text-sm text-[#667085]">{periods.length ? "No period by that name." : "No period yet."}</li> : null}
          </ul>
          <button type="button" onClick={() => addPeriod()} className={ADD}>
            <Plus size={15} /> Add a period
          </button>
        </Card>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title="Discard your changes?"
        description="The settings you changed here are not saved yet. Press Keep editing, then Save, to keep them."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => {
          const go = pending;
          setPending(null);
          go?.();
        }}
        onClose={() => setPending(null)}
      />
    </section>
  );
}

/** Session lengths to shorten, every quarter of an hour from 30 minutes to 6 hours, and the cuts, every 5 minutes. */
const SESSION_STEPS = Array.from({ length: (360 - 30) / 15 + 1 }, (_, at) => 30 + at * 15);
const CUTS = Array.from({ length: 24 }, (_, at) => (at + 1) * 5).map((minutes) => ({ value: String(minutes), label: `${lengthWords(minutes)} shorter` }));

/**
 * A period's fifth rule (7 Dec 2026): its sessions shorter, a fixed cut per session length — 15
 * minutes off a 1h30, 30 off a 3h — taken off the end of each class of that length on the period's
 * days. Ticked, it lists the lengths this semester's classes have; a length in use it doesn't list
 * is said, since those classes keep their full length. A session shortened counts at its real
 * length: the courses make the time up in other weeks (user, 7 Dec 2026).
 */
function ShorterSessions({
  shorter,
  icon,
  inUse,
  notFor,
  cohorts,
  noMakeUp,
  onChange,
  onIcon,
  onNoMakeUp,
}: {
  shorter: ShorterSession[] | undefined;
  /** The icon its classes are marked with on the plan, by name; none for the clock. */
  icon: string | undefined;
  inUse: LengthInUse[];
  /** The period names teachers it is not for: shorter sessions are still everybody's. */
  notFor: boolean;
  /** The semester's cohorts, to say whose courses needn't make up the time (9 Dec 2026). */
  cohorts: PeriodCohort[];
  noMakeUp: PeriodCohort[] | undefined;
  onChange: (next: ShorterSession[] | undefined) => void;
  onIcon: (name: string) => void;
  onNoMakeUp: (next: PeriodCohort[]) => void;
}) {
  const excused = new Set((noMakeUp ?? []).map((cohort) => cohort.id));
  const on = shorter !== undefined;
  const rows = shorter ?? [];
  const listed = new Set(rows.map((each) => each.length));
  const missing = inUse.filter((each) => !listed.has(each.minutes) && each.minutes >= 20);
  const sorted = (next: ShorterSession[]) => [...next].sort((a, b) => a.length - b.length);
  const lengthOptions = (current: number) =>
    [...new Set([...SESSION_STEPS, ...inUse.map((each) => each.minutes), current])]
      .filter((minutes) => minutes === current || !listed.has(minutes))
      .sort((a, b) => a - b)
      .map((minutes) => ({ value: String(minutes), label: `${lengthWords(minutes)} sessions` }));
  const change = (index: number, patch: Partial<ShorterSession>) => onChange(rows.map((each, at) => (at === index ? { ...each, ...patch } : each)));
  const another = [...inUse.map((each) => each.minutes), ...SESSION_STEPS].find((minutes) => !listed.has(minutes) && minutes >= 20) ?? 90;
  return (
    <div className="grid content-start gap-2 rounded-md border border-[#eef0f3] p-2">
      <label className="inline-flex items-center gap-2 text-sm text-[#344054]">
        <input
          type="checkbox"
          checked={on}
          onChange={(event) => onChange(event.target.checked ? shorterToStart(inUse) : undefined)}
          className="h-4 w-4 accent-[#1f4e79]"
        />
        <PeriodMark name={icon} size={14} className="text-[#1f6f62]" />
        Shorter sessions
      </label>
      {on ? (
        <>
          <span className="text-xs text-[#667085]">
            Each length loses a fixed time off its end. A shorter session counts at its real length: course leads make the time up
            in other weeks, except for the cohorts chosen under &ldquo;No need to make up for&rdquo;.
          </span>
          {/* The icon its shorter classes are marked with on the plan, and on the course leads' weeks (7 Dec 2026). */}
          <div role="group" aria-label="Marked with" className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs font-medium text-[#344054]">Marked with</span>
            {PERIOD_ICONS.map(({ name, label, Icon }) => {
              const chosen = (icon ?? "clock") === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={chosen}
                  aria-label={label}
                  title={label}
                  onClick={() => onIcon(name)}
                  className={`rounded-md border p-1.5 ${
                    chosen ? "border-[#1f6f62] bg-[#e6f4f1] text-[#1f6f62]" : "border-[#d9dee7] bg-white text-[#667085] hover:bg-[#f8fafc]"
                  }`}
                >
                  <Icon size={14} aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <ul aria-label="Session lengths it shortens" className="grid gap-1.5">
            {rows.map((each, index) => {
              const left = each.length - each.cut;
              const low = left < SHORTEST_SHORTENED;
              return (
                <li key={index} className="flex flex-wrap items-center gap-2 text-sm text-[#344054]">
                  <div className="w-36">
                    <SelectMenu
                      size="small"
                      label={`Session length ${index + 1}`}
                      value={String(each.length)}
                      onChange={(value) => change(index, { length: Number(value) })}
                      options={lengthOptions(each.length)}
                    />
                  </div>
                  <div className="w-36">
                    <SelectMenu
                      size="small"
                      label={`How much shorter ${lengthWords(each.length)} sessions are`}
                      value={String(each.cut)}
                      onChange={(value) => change(index, { cut: Number(value) })}
                      options={CUTS}
                    />
                  </div>
                  <span className={`text-xs ${low ? "font-semibold text-[#b54708]" : "text-[#475467]"}`}>
                    → {left > 0 ? lengthWords(left) : "nothing left"}
                    {low && left > 0 ? `: under ${SHORTEST_SHORTENED} minutes` : ""}
                  </span>
                  <button
                    type="button"
                    aria-label={`Stop shortening ${lengthWords(each.length)} sessions`}
                    onClick={() => onChange(rows.filter((_, at) => at !== index))}
                    className={REMOVE}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
          {missing.length ? (
            <p className="text-xs text-[#b54708]">
              Kept full length:{" "}
              {missing
                .map((each) => `${lengthWords(each.minutes)}${each.courses.length ? ` (${each.courses.slice(0, 3).join(", ")}${each.courses.length > 3 ? "…" : ""})` : ""}`)
                .join(" · ")}
              .{" "}
              <button
                type="button"
                onClick={() => onChange(sorted([...rows, ...missing.map((each) => ({ length: each.minutes, cut: Math.min(15, each.minutes - 15) }))]))}
                className="font-semibold underline"
              >
                Shorten them too
              </button>
            </p>
          ) : null}
          <button type="button" onClick={() => onChange(sorted([...rows, { length: another, cut: 15 }]))} className={`${ADD} text-xs`}>
            <Plus size={14} /> Add a session length
          </button>
          {/*
            * Whose courses needn't make the time up (user, 9 Dec 2026: Foundation Year doesn't). Their
            * classes are shortened all the same; a course taken only by these cohorts counts the
            * shorter sessions at their usual length, so no lead is asked to make them up.
            */}
          {cohorts.length ? (
            <div className="grid gap-1">
              <div role="group" aria-label="No need to make up for" className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-xs font-medium text-[#344054]">No need to make up for</span>
                {cohorts.map((cohort) => {
                  const chosen = excused.has(cohort.id);
                  return (
                    <button
                      key={cohort.id}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() =>
                        onNoMakeUp(chosen ? (noMakeUp ?? []).filter((each) => each.id !== cohort.id) : [...(noMakeUp ?? []), cohort])
                      }
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        chosen ? "border-[#1f6f62] bg-[#e6f4f1] text-[#1f6f62]" : "border-[#d9dee7] bg-white text-[#667085] hover:bg-[#f8fafc]"
                      }`}
                    >
                      {cohort.name}
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-[#667085]">
                {excused.size
                  ? "Their classes are still shorter, but nobody is asked to make the time up: a course taken only by these cohorts counts those sessions at their usual length."
                  : "Every course makes the time up. Choose a cohort whose courses needn't, such as the Foundation Year."}
              </span>
            </div>
          ) : null}
          {notFor ? <span className="text-xs text-[#667085]">Sessions are shorter for everybody, the teachers below too.</span> : null}
        </>
      ) : null}
    </div>
  );
}
