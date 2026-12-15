/**
 * The timetabling brief (27 Nov 2026): what the timetabling team is sent for a semester, as a
 * PDF to read rather than a sheet to filter. The team agreed to it in place of the Excel file.
 *
 * The user's choices: by course, then teachers. Part 1 is each cohort's courses, each with its
 * classes (CRN, teacher, hours, session length, students, what Groups & CRNs says of it) and the
 * weeks its lead laid out, a strip of teaching weeks with the sessions in each, the exams and the
 * order asked for. Part 2 is each teacher of those classes, their hard and soft constraints drawn
 * on a week and listed in words, their limits, needs and note. A teacher's reasons are never
 * printed. Retired groups are left out: there is nothing to book.
 *
 * Built in the browser, from the same rows as the Timetable workbook.
 */

import type { jsPDF as JsPdf } from "jspdf";

import {
  COMPONENTS,
  examClasses,
  figure,
  heldOf,
  hoursIn,
  hoursLaidOut,
  hoursWords,
  notMadeUpIn,
  orderWords,
  rowWords,
  rowsOf,
  shortenedBy,
  usualIn,
  weekLengths,
  withWeeksOff,
  type Component,
  type CoursePlan,
  type CoursePlanSemester,
  type TeachingWeek,
} from "@/services/coursePlans";
import type { Mutualized } from "@/services/portalLists";
import type { Period, Plan, PlanClass, PlanSection } from "@/services/semesterPlans";
import { holidayRanges, noMakeUpWords, periodDates, rangeDays } from "@/services/semesterSettings";
import {
  DAY_SHORT,
  answerLines,
  clockOf,
  describeLine,
  isoPlus,
  isoWeekday,
  lengthWords,
  periodRules,
  shorterWords,
  teachingWeeks,
  type WishBlock,
  type WishSemester,
  type WishTeacher,
} from "@/services/teacherWishes";
import { answerWords, rowKeyOf, teacherWords, type TeacherWords } from "@/services/timetableConstraints";
import type { RequestSheet } from "@/services/timetableExport";
import { formatDayAndMonth } from "@/services/weekSchedule";

// ------------------------------------------------------------------ what it says

/**
 * A column of the week strips: a teaching week, or a week off between two; each with the holidays
 * in it. A teaching week a period's shorter sessions fall in (Ramadan) names that period.
 */
export type BriefWeek = { number: number; monday: string; holidays: string[]; shorter?: string } | { off: string; holidays: string[] };

export type BriefClass = {
  /** "TD 1", "CM A": the class's type and its group. */
  label: string;
  crn: string;
  teacher: string;
  hours: string;
  length: string;
  students: number | "";
  /** What Groups & CRNs says of it, typed there: room, time and day, constraints, comments. */
  notes: string;
  /** The row of its course's weeks it follows ("CM:1", "TD"), "" without a course plan. */
  rowKey: string;
};

/** A row of a course's week strip: a component or a part of one, and its sessions week by week. */
export type BriefStrip = {
  /** The course plan's row: "CM", "CM:2". */
  key: string;
  label: string;
  hours: string;
  /**
   * By week number: each session's length (0 where the course has no length yet), how many of
   * them are exams, whether one lasts other than usual, and the week's usual length — shorter in
   * a week of Ramadan's shorter sessions.
   */
  cells: Record<string, { lengths: number[]; exams: number; own: boolean; usual: number }>;
  /** The row's usual session length, said once above the strip, and what it lasts in a period's shorter weeks. */
  usual: number | null;
  inShorter: { label: string; length: number }[];
  /** The hours its sessions add up to over the semester, and the hours it is due (8 Dec 2026). */
  laidOut: number;
  due: number | null;
  /** What a period's shorter sessions take off it: `[{ label: "Ramadan", hours: 1.5 }]`. */
  taken: { label: string; hours: number }[];
  /** A class as the Semester plan places it, rather than a row of its lead's weeks (15 Dec 2026). */
  placed?: boolean;
  /** Its CRN, on every class's row as placed, said under its name in the strip. */
  crn?: string;
};

/** "TD 1 · Mathematics (23695)": a strip row as the lines under the weeks name it — a class with its CRN. */
export function rowName(row: Pick<BriefStrip, "label" | "crn">): string {
  return row.crn ? `${row.label} (${row.crn})` : row.label;
}

export type BriefCourse = {
  code: string;
  title: string;
  lead: string;
  /** Taught to the mathematicians and the physicists at once: "yes", "no", or "" not said. */
  mutualized: Mutualized;
  /** What the lead wrote beside their weeks, and why their weeks run unevenly, when they said. */
  leadNote: string;
  paceReason: string;
  classes: BriefClass[];
  strip: BriefStrip[];
  /** Exams, the order asked for — or, not laid out, what was typed. */
  lines: string[];
  /** The same apart, for the Excel brief: each exam, the order, and the weeks as typed when not laid out. */
  exams: string[];
  order: string;
  laidOut: boolean;
  typed: string[];
  /** Its weeks are its classes' as placed on the Semester plan, a row a class, not its lead's (15 Dec 2026). */
  placed?: boolean;
};

/**
 * Where a brief's weeks come from (user, 15 Dec 2026): the course leads' answers — their
 * course plans, a row per CM, TD or TP — or the Semester plan, a row per class as placed.
 */
export type WeeksFrom = "leads" | "plan";

/** Where a brief's weeks come from, as its front page and the Excel brief's first sheet say it. */
export function weeksFromWords(from: WeeksFrom): string {
  return from === "plan"
    ? "Weeks as placed on the Semester plan: a row per class, each week the sessions placed for it."
    : "Weeks as the course leads laid them out in their course plans: a row per CM, TD or TP.";
}

/**
 * A period binding everybody (Ramadan), in words, with its dates to find the weeks it touches.
 * The teachers it is not for are left out (user, 8 Dec 2026: "no need to mention prof
 * exceptions"). Its shorter sessions apart, for the warning before Part 1: each length and what it
 * lasts, and the teaching weeks they fall in.
 */
export type BriefPeriod = {
  label: string;
  from: string;
  to: string;
  words: string;
  shorter: { length: string; lasts: string }[];
  weeks: number[];
  /** The cohorts whose courses needn't make up its shorter sessions: ["FYS"] (9 Dec 2026); absent for none. */
  noMakeUp?: string[];
};

/**
 * A holiday or a period for everybody, a row of the Excel brief's Dates sheet: a holiday of
 * several days is one row, and a period's rules are a column each, "" where it has none.
 */
export type BriefDate = {
  kind: "Holiday" | "Period";
  name: string;
  from: string;
  to: string;
  days: string;
  endsBy: string;
  longest: string;
  between: string;
  dailyMax: string;
  /** Its shorter sessions (Ramadan, 7 Dec 2026): "1h30 → 1h15, 3h → 2h30"; "" for none. */
  shorter: string;
};

/**
 * A line of a teacher's answer with its parts apart, for the Excel brief's Teachers sheet: a
 * block a row per day, so a filter on Tuesday finds it. Reasons are never kept.
 */
export type BriefTeacherRow = {
  kind: "Hard" | "Soft" | "Hard limit" | "Soft limit" | "Needs" | "Note" | "Nothing asked" | "No answer yet";
  day: string;
  from: string;
  to: string;
  weeks: string;
  details: string;
};

export type BriefCohort = { name: string; courses: BriefCourse[] };

/** A block of a teacher's week, drawn: every week, or every week from one. One week's are listed, not drawn. */
export type BriefBlock = { hard: boolean; days: number[]; from: number; to: number; fromWeek: number | null };

export type BriefTeacher = {
  name: string;
  answer: string;
  /** "MATH-233 TD 1 (31010)": what they teach in the brief. */
  classes: string[];
  words: TeacherWords | null;
  blocks: BriefBlock[];
  rows: BriefTeacherRow[];
};

export type Brief = {
  semester: string;
  /** Whose classes: a cohort's name, or "All cohorts". */
  scope: string;
  made: string;
  /** "Week 1 starts Mon 25 Jan 2027 · 17 teaching weeks · ends Fri 21 May 2027"; "" without dates. */
  calendar: string;
  weeks: BriefWeek[];
  periods: BriefPeriod[];
  /** Every holiday of the semester, a line each: "Wed 31 Mar 2027 — Eid al-Fitr". */
  holidays: string[];
  /** The holidays and the periods, earliest first, for the Excel brief. */
  dates: BriefDate[];
  grid: { days: number[]; firstHour: number; lastHour: number };
  cohorts: BriefCohort[];
  teachers: BriefTeacher[];
  /** What could not be read for the semester and is missing from the brief. */
  missing: string[];
  /** Where the courses' weeks come from: the leads' course plans, or the Semester plan. */
  weeksFrom: WeeksFrom;
};

/** "Wed 31 Mar", "Wed 31 Mar 2027": a date as the brief says it. */
function dayWords(iso: string, year = false): string {
  return `${DAY_SHORT[isoWeekday(iso)]} ${formatDayAndMonth(iso)}${year ? ` ${iso.slice(0, 4)}` : ""}`;
}

/** "Mon–Fri", "Mon, Wed": days of the week, three or more in a row as a range. */
function daysWords(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const inARow = sorted.every((day, index) => !index || day === sorted[index - 1] + 1);
  if (sorted.length >= 3 && inARow) return `${DAY_SHORT[sorted[0]]}–${DAY_SHORT[sorted[sorted.length - 1]]}`;
  return sorted.map((day) => DAY_SHORT[day]).join(", ");
}

/**
 * The semester's weeks: teaching weeks with their Mondays and the weeks off between, each with
 * the holidays in it. The Semester plan's own settings first, which hold the breaks, holidays and
 * periods (user, 27 Nov 2026: "the semester blocks we have and all of them"); else the course
 * plans' weeks; else the preferences request's calendar.
 */
function briefWeeks(plan: Plan | null, plans: CoursePlanSemester | null, wishes: WishSemester | null): BriefWeek[] {
  const holidays = plan?.holidays ?? [];
  const inWeek = (monday: string) =>
    holidays
      .filter((holiday) => holiday.date >= monday && holiday.date <= isoPlus(monday, 6))
      .map((holiday) => `${dayWords(holiday.date)} ${holiday.label}`.trim());
  const weeks: TeachingWeek[] = plan?.weekOne
    ? teachingWeeks(plan).map((week) => ({ week: week.number, monday: week.monday, holidays: [] }))
    : plans?.weeks.length
      ? plans.weeks
      : teachingWeeks(wishes?.calendar).map((week) => ({ week: week.number, monday: week.monday, holidays: [] }));
  // The server says which period's shorter sessions a week is in, as the course plans count them.
  const shorterIn = new Map((plans?.weeks ?? []).filter((week) => week.shorter).map((week) => [week.week, week.shorter!.label]));
  const shorter = (number: number) => (shorterIn.has(number) ? { shorter: shorterIn.get(number)! } : {});
  if (weeks.some((week) => !week.monday)) return weeks.map((week) => ({ number: week.week, monday: "", holidays: [], ...shorter(week.week) }));
  return withWeeksOff(weeks).map((column) =>
    column.week
      ? {
          number: column.week.week,
          monday: column.week.monday,
          holidays: plan
            ? inWeek(column.week.monday)
            : column.week.holidays.map((holiday) => `${dayWords(holiday.date)} ${holiday.label}`.trim()),
          ...shorter(column.week.week),
        }
      : { off: column.off, holidays: inWeek(column.off) },
  );
}

/**
 * "Ramadan, 8 Feb – 9 Mar: classes end by 15:00 · longest class 1h30, Mon–Fri"; one date for a
 * period of a day. Never the teachers it is not for.
 */
function periodOf(period: Period, weeks: BriefWeek[]): BriefPeriod {
  const days = period.days.length && period.days.length < 7 ? `, ${daysWords(period.days)}` : "";
  const shorter = [...(period.shorter ?? [])]
    .sort((a, b) => a.length - b.length)
    .map((each) => ({ length: lengthWords(each.length), lasts: lengthWords(each.length - each.cut) }));
  // The shorter sessions in words the PDF's font can set, without an arrow.
  const rules = [
    ...periodRules(period).filter((rule) => !rule.startsWith("sessions shorter")),
    ...(shorter.length ? [`shorter sessions: ${shorter.map((each) => `${each.length} lasts ${each.lasts}`).join(", ")}`] : []),
    ...(shorter.length && noMakeUpWords(period) ? [noMakeUpWords(period)] : []),
  ];
  return {
    label: period.label,
    from: period.from,
    to: period.to,
    words: `${period.label}, ${periodDates(period)}${rules.length ? `: ${rules.join(" · ")}` : ""}${days}`,
    shorter,
    weeks: period.shorter?.length
      ? weeks.flatMap((week) => ("number" in week && week.shorter === period.label ? [week.number] : []))
      : [],
    ...(period.shorter?.length && period.noMakeUp?.length ? { noMakeUp: period.noMakeUp.map((cohort) => cohort.name) } : {}),
  };
}

/** "1.5": a figure Groups & CRNs holds as typed, when it is one. */
const isFigure = (text: string) => /^\d+(?:[.,]\d+)?$/.test(text.trim());

/**
 * A class's session length: what its row says when that is a length, else what its course says
 * for its component or part — Groups & CRNs sets lengths on the course (23 Nov 2026), and a row
 * often says nothing of its own.
 */
function lengthOf(typed: string, plan: CoursePlan | undefined, type: string, crn: string): string {
  if (isFigure(typed)) return typed.trim();
  const component = type.trim().toUpperCase() as Component;
  const held = plan && (COMPONENTS as readonly string[]).includes(component) ? heldOf(plan, rowKeyOf(plan, component, crn)) : undefined;
  return held?.length ? figure(held.length) : typed.trim();
}

/** "1st", "2nd", "3rd", "4th": a session's place in its week. */
function ordinal(place: number): string {
  const tens = place % 100;
  if (tens >= 11 && tens <= 13) return `${place}th`;
  return `${place}${["th", "st", "nd", "rd"][place % 10] ?? "th"}`;
}

/**
 * A course's weeks, as its lead laid them out: a strip row per component or part, each week's
 * sessions with their lengths, and the lines under it — each exam's week, session and length,
 * and the order asked for.
 */
function planOf(
  plan: CoursePlan | undefined,
  typed: string[],
  weeks: TeachingWeek[],
): { strip: BriefStrip[]; lines: string[]; exams: string[]; order: string; laidOut: boolean; typed: string[] } {
  const strip: BriefStrip[] = [];
  const exams: string[] = [];
  for (const row of plan ? rowsOf(plan) : []) {
    const laid = Object.entries(plan!.weeks[row.key] ?? {}).filter(([, count]) => count > 0);
    if (!laid.length) continue;
    const examsOf = plan!.exams?.[row.key] ?? {};
    const own = plan!.lengths?.[row.key] ?? {};
    strip.push({
      key: row.key,
      label: rowWords(row.key),
      hours: hoursWords(row.component, row.held),
      cells: Object.fromEntries(
        laid.map(([week, count]) => [
          week,
          {
            // As each session counts: a usual one shorter in Ramadan's weeks (7 Dec 2026).
            lengths: weekLengths(plan!, plan!.lengths ?? {}, row.key, week, count),
            exams: (examsOf[week] ?? []).filter((place) => place <= count).length,
            own: Boolean(own[week]),
            usual: usualIn(plan!, row.key, week),
          },
        ]),
      ),
      usual: row.held.length ?? null,
      inShorter: [
        ...new Map(
          weeks
            .filter((week) => week.shorter && plan!.shorter?.[row.key]?.[String(week.week)] !== undefined)
            .map((week) => [week.shorter!.label, plan!.shorter![row.key]![String(week.week)]]),
        ).entries(),
      ].map(([label, length]) => ({ label, length })),
      laidOut: hoursLaidOut(plan!, plan!.weeks, row.key, plan!.lengths ?? {}),
      due: row.held.hours ?? null,
      taken: shortenedBy(plan!, plan!.weeks, row.key, plan!.lengths ?? {}, weeks).map(({ label, hours }) => ({ label, hours })),
    });
    for (const [week, places] of Object.entries(examsOf).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const count = plan!.weeks[row.key]?.[week] ?? 0;
      const lengths = weekLengths(plan!, plan!.lengths ?? {}, row.key, week, count);
      for (const place of places.filter((each) => each <= count)) {
        const length = lengths[place - 1];
        const which = [count > 1 ? `${ordinal(place)} session` : "", length ? `${figure(length)} h` : ""].filter(Boolean).join(", ");
        exams.push(`${rowWords(row.key)} exam in week ${week}${which ? ` (${which})` : ""}`);
      }
    }
  }
  if (!plan || !strip.length) {
    const said = [...new Set(typed.map((each) => each.trim()).filter(Boolean))];
    return {
      strip,
      lines: said.length ? said.map((each) => `Weeks as typed on Groups & CRNs: ${each}`) : ["Weeks not laid out by the course lead yet."],
      exams: [],
      order: "",
      laidOut: false,
      typed: said,
    };
  }
  const asked = orderWords(plan);
  const order = asked.length ? `In a week with both: ${asked.join("; ")}` : "";
  return { strip, lines: [...exams, order].filter(Boolean), exams, order, laidOut: true, typed: [] };
}

/** "10:30" → 630. */
function clockMinutes(at: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(at.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

/**
 * A course's weeks as the Semester plan places its classes (user, 15 Dec 2026): a strip row per
 * class — "TD 1", "CM A" — each week holding the sessions placed for it, at the length each is
 * placed for; exams as the course plan marks them on the calendar. A class is found by its CRN,
 * else by its group's name. Its hours count a session a period shortens (Ramadan) at its real
 * length, unless the course needn't make that period up (Foundation Year), as the course plans do.
 */
function placedOf(
  code: string,
  classes: BriefClass[],
  plan: Plan,
  coursePlan: CoursePlan | undefined,
  exams: Set<PlanClass>,
): { strip: BriefStrip[]; lines: string[]; exams: string[]; order: string; laidOut: boolean; typed: string[]; keys: string[] } {
  const sections = plan.sections.filter((section) => section.courseCode.toUpperCase() === code.toUpperCase());
  const placedFor = new Map<string, PlanClass[]>();
  for (const entry of plan.classes) placedFor.set(entry.sectionId, [...(placedFor.get(entry.sectionId) ?? []), entry]);
  const cuts = new Map<string, Map<number, number>>(
    (plan.periods ?? []).filter((period) => period.shorter?.length).map((period) => [period.label, new Map(period.shorter!.map((each) => [each.length, each.cut]))]),
  );
  const strip: BriefStrip[] = [];
  const examLines: string[] = [];
  const keys: string[] = [];
  // Every class with its CRN (user, 15 Dec 2026): only where two shared a name read as a slip.
  const nameOf = (entry: BriefClass) => rowName({ label: entry.label || entry.crn, crn: entry.label ? entry.crn : "" });
  classes.forEach((entry, index) => {
    const label = entry.label.trim().toLowerCase();
    const mine: PlanSection[] = entry.crn
      ? sections.filter((section) => section.crn === entry.crn)
      : sections.filter((section) => !section.crn && section.groupLabel.trim().toLowerCase() === label);
    const placed = mine
      .flatMap((section) => placedFor.get(section.id) ?? [])
      .sort((a, b) => a.meetsOn.localeCompare(b.meetsOn) || a.startsAt.localeCompare(b.startsAt));
    if (!placed.length) {
      keys.push("");
      return;
    }
    const key = `class:${index}`;
    keys.push(key);
    const lasts = (entry2: PlanClass) => Math.max(0, clockMinutes(entry2.endsAt) - clockMinutes(entry2.startsAt));
    const uncut = (entry2: PlanClass) => lasts(entry2) + (entry2.shortened?.minutes ?? 0);
    // Its usual length: the one it is placed at most often — a class placed at 1h45 every week is a
    // 1h45 class, whatever Groups & CRNs typed — the typed one breaking a tie.
    const typed = isFigure(entry.length) ? Math.round(Number(entry.length.replace(",", ".")) * 60) : 0;
    const often = new Map<number, number>();
    for (const each of placed) often.set(uncut(each), (often.get(uncut(each)) ?? 0) + 1);
    const usual =
      [...often.entries()].sort((a, b) => b[1] - a[1] || Number(b[0] === typed) - Number(a[0] === typed) || a[0] - b[0])[0]?.[0] || typed;
    const byWeek = new Map<number, PlanClass[]>();
    for (const each of placed) byWeek.set(each.week, [...(byWeek.get(each.week) ?? []), each]);
    const cells: BriefStrip["cells"] = {};
    let laid = 0;
    const taken = new Map<string, number>();
    const inShorter = new Map<string, number>();
    for (const [week, held] of [...byWeek.entries()].sort((a, b) => a[0] - b[0])) {
      const lengths = held.map((each) => lasts(each) / 60);
      // In a week of shorter sessions the usual one is the shorter: a class of the usual length, cut.
      const cutUsual = held.find((each) => each.shortened && uncut(each) === usual);
      const weekUsual = (cutUsual ? lasts(cutUsual) : usual) / 60;
      cells[String(week)] = {
        lengths,
        exams: held.filter((each) => exams.has(each)).length,
        own: lengths.some((length) => Math.abs(length - weekUsual) > 0.01),
        usual: weekUsual,
      };
      for (const each of held) {
        const cut = each.shortened;
        const excused = cut && coursePlan ? notMadeUpIn(coursePlan, week)?.label === cut.label : false;
        laid += (excused ? uncut(each) : lasts(each)) / 60;
        if (cut && !excused) taken.set(cut.label, (taken.get(cut.label) ?? 0) + cut.minutes / 60);
        if (cut && usual) {
          const minus = cuts.get(cut.label)?.get(usual);
          if (minus !== undefined) inShorter.set(cut.label, (usual - minus) / 60);
        }
      }
      held.forEach((each, at) => {
        if (!exams.has(each)) return;
        const which = [held.length > 1 ? `${ordinal(at + 1)} session` : "", `${figure(lasts(each) / 60)} h`].filter(Boolean).join(", ");
        examLines.push(`${nameOf(entry)} exam in week ${week} (${which})`);
      });
    }
    strip.push({
      key,
      label: entry.label || entry.crn,
      crn: entry.label ? entry.crn : "",
      hours: entry.hours,
      cells,
      usual: usual ? usual / 60 : null,
      inShorter: [...inShorter.entries()].map(([label2, length]) => ({ label: label2, length })),
      laidOut: Math.round(laid * 100) / 100,
      due: hoursIn(entry.hours),
      taken: [...taken.entries()].map(([label2, hours]) => ({ label: label2, hours: Math.round(hours * 100) / 100 })),
      placed: true,
    });
  });
  const asked = coursePlan ? orderWords(coursePlan) : [];
  const order = asked.length ? `In a week with both: ${asked.join("; ")}` : "";
  if (!strip.length) {
    return { strip, lines: ["Not placed on the Semester plan yet."], exams: [], order, laidOut: false, typed: [], keys };
  }
  const unplaced = classes.filter((_, index) => !keys[index]).map(nameOf);
  return {
    strip,
    lines: [...examLines, order, unplaced.length ? `Not placed on the Semester plan yet: ${unplaced.join(", ")}.` : ""].filter(Boolean),
    exams: examLines,
    order,
    laidOut: true,
    typed: [],
    keys,
  };
}

const NO_ANSWER: BriefTeacherRow[] = [{ kind: "No answer yet", day: "", from: "", to: "", weeks: "", details: "" }];

/** "Week 5 only (Tue 23 Feb)", "From week 5 (22 Feb)", "Whole semester": which weeks a block holds for. */
function blockWeeks(block: Pick<WishBlock, "repeat" | "week">, day: number, numberOf: Map<string, number>): string {
  if (block.repeat === "all") return "Whole semester";
  const number = numberOf.get(block.week);
  if (block.repeat === "from") return number ? `From week ${number} (${formatDayAndMonth(block.week)})` : `From ${formatDayAndMonth(block.week)}`;
  const date = block.week ? dayWords(isoPlus(block.week, day - 1)) : "";
  return [number ? `Week ${number} only` : "That week only", date && `(${date})`].filter(Boolean).join(" ");
}

/**
 * A teacher's answer as the Teachers sheet's rows: their blocks a row per day, hard before soft
 * and by day and hour; then their limits, needs and note. Never their reasons.
 */
function teacherRows(teacher: WishTeacher, numberOf: Map<string, number>): BriefTeacherRow[] {
  const wishes = teacher.wishes;
  if (!wishes) return NO_ANSWER;
  const blocks: { row: BriefTeacherRow; order: number[] }[] = (wishes.blocks ?? []).flatMap((block) =>
    [...block.days]
      .sort((a, b) => a - b)
      .map((day) => ({
        row: {
          kind: block.kind === "constraint" ? ("Hard" as const) : ("Soft" as const),
          day: DAY_SHORT[day],
          from: clockOf(block.from),
          to: clockOf(block.to),
          weeks: blockWeeks(block, day, numberOf),
          details: "",
        },
        order: [block.kind === "constraint" ? 0 : 1, block.repeat === "once" ? 1 : 0, day, block.from],
      })),
  );
  blocks.sort((left, right) => {
    for (let at = 0; at < left.order.length; at += 1) if (left.order[at] !== right.order[at]) return left.order[at] - right.order[at];
    return 0;
  });
  const limits = answerLines([], wishes.limits ?? {}, wishes.limitKinds ?? {}).map((line) => ({
    kind: line.level === "must" ? ("Hard limit" as const) : ("Soft limit" as const),
    day: "",
    from: "",
    to: "",
    weeks: "Whole semester",
    details: describeLine(line),
  }));
  const said = (kind: "Needs" | "Note", text: string | undefined) =>
    text?.trim() ? [{ kind, day: "", from: "", to: "", weeks: "", details: text.trim() }] : [];
  const rows: BriefTeacherRow[] = [
    ...blocks.map(({ row }) => row),
    ...limits,
    ...said("Needs", wishes.needs),
    ...said("Note", wishes.note),
  ];
  return rows.length ? rows : [{ kind: "Nothing asked", day: "", from: "", to: "", weeks: "", details: "" }];
}

/** The Semester plan's holidays, those of one name on following days as one, and its periods: earliest first. */
function datesOf(plan: Plan | null): BriefDate[] {
  if (!plan) return [];
  const none = { endsBy: "", longest: "", between: "", dailyMax: "", shorter: "" };
  const holidays: BriefDate[] = holidayRanges(plan.holidays ?? []).map((range) => {
    const count = rangeDays(range);
    return { kind: "Holiday", name: range.label, from: range.from, to: range.to, days: `${count} day${count === 1 ? "" : "s"}`, ...none };
  });
  const periods: BriefDate[] = (plan.periods ?? [])
    .filter((period) => period.from && period.to)
    .map((period) => ({
      kind: "Period",
      name: period.label,
      from: period.from,
      to: period.to,
      days: period.days.length ? (period.days.length === 7 ? "every day" : daysWords(period.days)) : "",
      endsBy: period.endsBy ?? "",
      longest: period.longest ? lengthWords(period.longest) : "",
      between: period.blockFrom && period.blockTo ? `${period.blockFrom}–${period.blockTo}` : "",
      dailyMax: period.dailyMax ? lengthWords(period.dailyMax) : "",
      shorter: period.shorter?.length ? [shorterWords(period.shorter), noMakeUpWords(period)].filter(Boolean).join("; ") : "",
    }));
  return [...holidays, ...periods].sort((left, right) => left.from.localeCompare(right.from) || left.kind.localeCompare(right.kind));
}

/**
 * The brief, from the Timetable workbook's own rows (made without the answers folded in, so
 * what was typed and what was answered stay apart), the semester's answers and its course plans.
 */
export function briefOf(input: {
  sheets: RequestSheet[];
  semester: string;
  scope: string;
  wishes: WishSemester | null;
  plans: CoursePlanSemester | null;
  /** The Semester plan's settings: its weeks, breaks, holidays and periods. */
  plan?: Plan | null;
  /** Where the courses' weeks come from: the leads' course plans (the default), or the Semester plan's classes. */
  weeksFrom?: WeeksFrom;
  made?: Date;
}): Brief {
  const { sheets, wishes, plans } = input;
  const plan = input.plan ?? null;
  const weeksFrom: WeeksFrom = input.weeksFrom === "plan" && plan ? "plan" : "leads";
  const placedExams = weeksFrom === "plan" && plan ? examClasses(plan, new Map((plans?.courses ?? []).map((each) => [each.courseCode.toUpperCase(), each]))) : new Set<PlanClass>();
  const byCourse = new Map((plans?.courses ?? []).map((plan) => [plan.courseCode.toUpperCase(), plan]));
  const byTeacher = new Map((wishes?.teachers ?? []).map((teacher) => [teacher.teacherId, teacher]));
  const collection = wishes?.collection ?? null;
  const grid = {
    days: collection?.days.length ? [...collection.days].sort((a, b) => a - b) : [1, 2, 3, 4, 5],
    firstHour: collection?.firstHour ?? 8,
    lastHour: collection?.lastHour ?? 18,
  };
  const numberOf = new Map(teachingWeeks(wishes?.calendar).map((week) => [week.monday, week.number]));

  const cohorts: BriefCohort[] = [];
  const teaching = new Map<string, { name: string; classes: string[] }>();
  for (const sheet of sheets) {
    const courses = new Map<string, { title: string; mutualized: Mutualized; classes: BriefClass[]; typed: string[] }>();
    for (const row of sheet.rows) {
      if (row.retired) continue;
      const code = row.courseCode || `${row.subject}-${row.courseNumber}`;
      const held = courses.get(code) ?? { title: row.courseTitle || row.courseName, mutualized: row.mutualized ?? "", classes: [], typed: [] };
      const label = [row.type, row.group].filter(Boolean).join(" ");
      const coursePlan = byCourse.get(code.toUpperCase());
      const component = row.type.trim().toUpperCase() as Component;
      held.classes.push({
        rowKey: coursePlan && (COMPONENTS as readonly string[]).includes(component) ? rowKeyOf(coursePlan, component, row.crn) : "",
        label,
        crn: row.crn,
        teacher: row.teacher,
        hours: row.hours,
        length: lengthOf(row.duration, coursePlan, row.type, row.crn),
        students: row.anticipated,
        notes: [
          row.roomPref && `Room: ${row.roomPref}`,
          row.timePref && `Time: ${row.timePref}`,
          row.dayPref && `Day: ${row.dayPref}`,
          row.constraints,
          row.comments,
        ]
          .filter(Boolean)
          .join(" · "),
      });
      held.typed.push(row.weeks);
      courses.set(code, held);
      if (row.teacherId) {
        const who = teaching.get(row.teacherId) ?? { name: row.teacher, classes: [] };
        who.classes.push(`${code} ${label}${row.crn ? ` (${row.crn})` : ""}`);
        teaching.set(row.teacherId, who);
      }
    }
    if (!courses.size) continue;
    cohorts.push({
      name: sheet.heading,
      courses: [...courses.entries()].map(([code, held]) => {
        const course = byCourse.get(code.toUpperCase());
        if (weeksFrom === "plan" && plan) {
          const placed = placedOf(code, held.classes, plan, course, placedExams);
          // Each class follows its own row of the strip: the Excel brief's Classes sheet reads it so.
          held.classes.forEach((entry, index) => (entry.rowKey = placed.keys[index] ?? ""));
          return {
            code,
            title: held.title,
            lead: course?.leadName ?? "",
            mutualized: held.mutualized,
            leadNote: course?.note?.trim() ?? "",
            paceReason: "",
            classes: held.classes,
            strip: placed.strip,
            lines: placed.lines,
            exams: placed.exams,
            order: placed.order,
            laidOut: placed.laidOut,
            typed: placed.typed,
            placed: true,
          };
        }
        const laid = planOf(course, held.typed, plans?.weeks ?? []);
        return {
          code,
          title: held.title,
          lead: course?.leadName ?? "",
          mutualized: held.mutualized,
          leadNote: course?.note?.trim() ?? "",
          paceReason: course?.paceReason?.trim() ?? "",
          classes: held.classes,
          strip: laid.strip,
          lines: laid.lines,
          exams: laid.exams,
          order: laid.order,
          laidOut: laid.laidOut,
          typed: laid.typed,
        };
      }),
    });
  }

  const teachers: BriefTeacher[] = [...teaching.entries()]
    .map(([teacherId, who]) => {
      const answered = byTeacher.get(teacherId);
      const words = answered ? teacherWords(answered, collection, wishes?.calendar) : null;
      return {
        name: who.name,
        answer: answered ? answerWords(answered) : "No answer yet",
        classes: [...new Set(who.classes)],
        words,
        blocks: (answered?.wishes?.blocks ?? [])
          .filter((block) => block.repeat !== "once")
          .map((block) => ({
            hard: block.kind === "constraint",
            days: block.days,
            from: block.from,
            to: block.to,
            fromWeek: block.repeat === "from" ? (numberOf.get(block.week) ?? null) : null,
          }))
          // Every week's first, so a block starting later is drawn over them, as the form layers them.
          .sort((left, right) => Number(left.fromWeek !== null) - Number(right.fromWeek !== null)),
        rows: answered ? teacherRows(answered, numberOf) : NO_ANSWER,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));

  const made = input.made ?? new Date();
  const weeks = briefWeeks(plan, plans, wishes);
  const teachingOnly = weeks.filter((week): week is Extract<BriefWeek, { number: number }> => "number" in week);
  const first = teachingOnly[0];
  const last = teachingOnly[teachingOnly.length - 1];
  const lastDay = Math.max(...grid.days);
  return {
    semester: input.semester,
    scope: input.scope,
    made: made.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
    calendar:
      first?.monday && last?.monday
        ? `Week 1 starts ${dayWords(first.monday, true)} · ${teachingOnly.length} teaching weeks · ends ${dayWords(isoPlus(last.monday, lastDay - 1), true)}`
        : "",
    weeks,
    periods: (plan?.periods ?? []).filter((period) => period.from && period.to).map((period) => periodOf(period, weeks)),
    holidays: [...(plan?.holidays ?? [])]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((holiday) => `${dayWords(holiday.date, true)} — ${holiday.label}`),
    dates: datesOf(plan),
    grid,
    cohorts,
    teachers,
    missing: [
      collection ? "" : "teachers' answers",
      weeksFrom === "leads" && !plans ? "course leads' weeks" : "",
      input.weeksFrom === "plan" && !plan ? "Semester plan" : "",
    ].filter(Boolean),
    weeksFrom,
  };
}

// ------------------------------------------------------------------ how it is drawn

type Rgb = [number, number, number];
const INK: Rgb = [23, 23, 23];
const SOFT: Rgb = [102, 112, 133];
const FAINT: Rgb = [152, 162, 179];
const NAVY: Rgb = [31, 78, 121];
const BAND: Rgb = [31, 56, 100];
const RULE: Rgb = [208, 213, 221];
const HEAD_FILL: Rgb = [242, 244, 247];
const OFF_FILL: Rgb = [228, 231, 236];
/** The form's own colours: a hard constraint red, a soft one yellow; an exam purple. */
const HARD: Rgb = [217, 100, 106];
const HARD_LIGHT: Rgb = [236, 178, 181];
const HARD_INK: Rgb = [166, 41, 47];
const SOFT_FILL: Rgb = [233, 189, 58];
const SOFT_LIGHT: Rgb = [244, 222, 157];
const SOFT_INK: Rgb = [122, 90, 0];
const EXAM: Rgb = [83, 56, 158];
const OWN: Rgb = [138, 97, 22];

const PAGE = { width: 595.28, height: 841.89, left: 36, right: 595.28 - 36, top: 40, bottom: 841.89 - 40 };
const WIDTH = PAGE.right - PAGE.left;

/**
 * The words as the PDF's built-in font can set them. Helvetica holds Western European letters
 * and the usual punctuation, not every character a teacher may type, so anything else is
 * written as "?" rather than as garbage.
 */
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
export function printable(text: string): string {
  return [...text.normalize("NFC")]
    .map((char) => {
      if (char === "\t") return " ";
      if (char === "\n") return char;
      const code = char.codePointAt(0) ?? 0;
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(char)) return char;
      if (char === "→") return "->";
      return "?";
    })
    .join("");
}

/** Where the pen is, and a page turned when what comes next would not fit. */
class Pen {
  y = PAGE.top;
  constructor(readonly doc: JsPdf) {}
  /** A new page unless `height` fits on this one; true when one was added. */
  need(height: number): boolean {
    if (this.y + height <= PAGE.bottom || this.y === PAGE.top) return false;
    this.page();
    return true;
  }
  page() {
    this.doc.addPage("a4", "portrait");
    this.y = PAGE.top;
  }
}

function font(doc: JsPdf, size: number, style: "normal" | "bold" | "italic" = "normal", color: Rgb = INK) {
  doc.setFont("helvetica", style);
  doc.setFontSize(size);
  doc.setTextColor(...color);
}

/** The lines `text` takes at `width`, in the font set now. */
function wrap(doc: JsPdf, text: string, width: number): string[] {
  return text ? (doc.splitTextToSize(printable(text), width) as string[]) : [];
}

/** A paragraph: its lines from `y`, `leading` apart; returns the height it took. */
function paragraph(doc: JsPdf, text: string, x: number, y: number, width: number, leading: number): number {
  const lines = wrap(doc, text, width);
  lines.forEach((line, index) => doc.text(line, x, y + index * leading));
  return lines.length * leading;
}

// The classes' table: its columns, left to right, across the page's width.
const CLASS_COLUMNS = [
  { name: "Class", width: 52 },
  { name: "CRN", width: 40 },
  { name: "Teacher", width: 112 },
  { name: "Hours", width: 34, align: "center" as const },
  { name: "Session", width: 38, align: "center" as const },
  { name: "Students", width: 40, align: "center" as const },
  { name: "Notes", width: WIDTH - 52 - 40 - 112 - 34 - 38 - 40 },
];
const CELL_PAD = 3;
const ROW_LEADING = 9.5;

function classCells(entry: BriefClass): string[] {
  return [
    entry.label,
    entry.crn || "—",
    entry.teacher || "—",
    // A figure in hours; anything else typed there, as typed.
    entry.hours && isFigure(entry.hours) ? `${entry.hours.trim()} h` : entry.hours,
    entry.length && isFigure(entry.length) ? `${entry.length} h` : entry.length,
    entry.students === "" ? "" : String(entry.students),
    entry.notes,
  ];
}

function classRowHeight(doc: JsPdf, entry: BriefClass): number {
  font(doc, 7.5);
  const lines = Math.max(1, ...classCells(entry).map((cell, index) => wrap(doc, cell, CLASS_COLUMNS[index].width - 2 * CELL_PAD).length));
  return lines * ROW_LEADING + 4;
}

function drawClassHeader(pen: Pen) {
  const { doc } = pen;
  doc.setFillColor(...HEAD_FILL);
  doc.rect(PAGE.left, pen.y, WIDTH, 13, "F");
  font(doc, 7, "bold", SOFT);
  let x = PAGE.left;
  for (const column of CLASS_COLUMNS) {
    doc.text(column.name, column.align === "center" ? x + column.width / 2 : x + CELL_PAD, pen.y + 9, { align: column.align ?? "left" });
    x += column.width;
  }
  pen.y += 13;
}

function drawClassRow(pen: Pen, entry: BriefClass) {
  const { doc } = pen;
  const height = classRowHeight(doc, entry);
  font(doc, 7.5);
  let x = PAGE.left;
  classCells(entry).forEach((cell, index) => {
    const column = CLASS_COLUMNS[index];
    if (index === 2 && !entry.teacher) doc.setTextColor(...FAINT);
    else if (index === 6) doc.setTextColor(...SOFT);
    else doc.setTextColor(...INK);
    wrap(doc, cell, column.width - 2 * CELL_PAD).forEach((line, at) => {
      doc.text(line, column.align === "center" ? x + column.width / 2 : x + CELL_PAD, pen.y + 9 + at * ROW_LEADING, { align: column.align ?? "left" });
    });
    x += column.width;
  });
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.4);
  doc.line(PAGE.left, pen.y + height, PAGE.right, pen.y + height);
  pen.y += height;
}

// The week strips: a label column, then a column a week, a narrow grey one for a week off, and
// the row's hours laid out against its hours due.
const STRIP_LABEL = 56;
/** A class's row (the Semester plan's): its name, and its CRN under it (15 Dec 2026). */
const STRIP_LABEL_PLACED = 86;
const labelWidthOf = (placed: boolean | undefined) => (placed ? STRIP_LABEL_PLACED : STRIP_LABEL);
const STRIP_HOURS = 50;
const OFF_WIDTH = 8;
const STRIP_ROW = 14;
/** A line of a week's cell that lists its sessions' lengths, one under another. */
const LENGTH_LINE = 6.2;
/** A week with a holiday: its heading amber, as the Excel brief marks it. */
const HOLIDAY_FILL: Rgb = [253, 233, 196];
const HOLIDAY_INK: Rgb = [146, 64, 14];
/** The strip's lighter ink: the × and + between a cell's figures. */
const OPERATOR: Rgb = [160, 170, 186];

/** A colour mixed toward white: `share` of white. */
function tint(color: Rgb, share = 0.84): Rgb {
  return color.map((value) => Math.round(value + (255 - value) * share)) as Rgb;
}

/** Each period's colour, as the semester at a glance gives it, by name. */
function periodColors(brief: Brief): Map<string, Rgb> {
  return new Map(brief.periods.map((period, index) => [period.label, PERIOD_COLORS[index % PERIOD_COLORS.length]]));
}

type StripColumn = { week: BriefWeek; x: number; width: number; tint: Rgb | null };

function stripColumns(weeks: BriefWeek[], colors: Map<string, Rgb>, labelWidth = STRIP_LABEL): StripColumn[] {
  const teaching = weeks.filter((week) => "number" in week).length;
  const offs = weeks.length - teaching;
  const width = teaching ? (WIDTH - labelWidth - STRIP_HOURS - offs * OFF_WIDTH) / teaching : 0;
  let x = PAGE.left + labelWidth;
  return weeks.map((week) => {
    const color = "number" in week && week.shorter ? colors.get(week.shorter) : undefined;
    const column = { week, x, width: "number" in week ? width : OFF_WIDTH, tint: color ? tint(color) : null };
    x += column.width;
    return column;
  });
}

/** A column's background: grey for a break, the period's tint where its sessions are shorter. */
function columnFill(doc: JsPdf, column: StripColumn, y: number, height: number) {
  const fill = !("number" in column.week) ? OFF_FILL : column.tint;
  if (!fill) return;
  doc.setFillColor(...fill);
  doc.rect(column.x, y, column.width, height, "F");
}

function drawStripHead(pen: Pen, weeks: BriefWeek[], colors: Map<string, Rgb>, placed = false) {
  const { doc } = pen;
  const height = 12;
  doc.setFillColor(...HEAD_FILL);
  doc.rect(PAGE.left, pen.y, WIDTH, height, "F");
  font(doc, 7, "bold", SOFT);
  doc.text("Week", PAGE.left + CELL_PAD, pen.y + 8.5);
  for (const column of stripColumns(weeks, colors, labelWidthOf(placed))) {
    if (!("number" in column.week)) {
      columnFill(doc, column, pen.y, height);
      continue;
    }
    const holiday = column.week.holidays.length > 0;
    if (holiday) {
      doc.setFillColor(...HOLIDAY_FILL);
      doc.rect(column.x, pen.y, column.width, height, "F");
    } else columnFill(doc, column, pen.y, height);
    // A period's shorter sessions: its colour across the top of the week.
    const color = column.week.shorter ? colors.get(column.week.shorter) : undefined;
    if (color) {
      doc.setFillColor(...color);
      doc.rect(column.x, pen.y, column.width, 1.6, "F");
    }
    font(doc, 7, "bold", holiday ? HOLIDAY_INK : SOFT);
    doc.text(String(column.week.number), column.x + column.width / 2, pen.y + 8.5, { align: "center" });
  }
  weekDividers(doc, stripColumns(weeks, colors, labelWidthOf(placed)), pen.y, height);
  font(doc, 6, "bold", SOFT);
  doc.text(placed ? "Placed / due" : "Laid out / due", PAGE.right - CELL_PAD, pen.y + 8.3, { align: "right" });
  pen.y += height;
}

/**
 * The pieces of a week's cell: how many sessions in bold, the × and + light, a length plain. `odd`
 * marks a session lasting other than the week's usual length, shown apart.
 */
export type CellPart = { text: string; role: "count" | "operator" | "length"; odd: boolean };

/**
 * A week's sessions: how many, the usual length said once above the strip — "2" — and a session
 * of another length with its length: "1 + 1 × 3h", one usual and one of 3 hours (user, 8 Dec
 * 2026: "since session length is fairly regular, no need to repeat everywhere, mention it once
 * above the table and only add exceptions"; and "use the actual multiplication symbol"). In a week
 * of Ramadan's shorter sessions the usual length is the shorter one. The count alone while the
 * course has no session length.
 */
export function cellParts(lengths: number[], usual: number): CellPart[] {
  if (!lengths.length) return [];
  if (lengths.some((length) => !length)) return [{ text: String(lengths.length), role: "count", odd: false }];
  const isUsual = (length: number) => usual > 0 && Math.abs(length - usual) < 0.001;
  const usualCount = lengths.filter(isUsual).length;
  const others = new Map<number, number>();
  for (const length of lengths.filter((each) => !isUsual(each))) others.set(length, (others.get(length) ?? 0) + 1);
  const parts: CellPart[] = usualCount ? [{ text: String(usualCount), role: "count", odd: false }] : [];
  for (const [length, count] of [...others.entries()].sort((a, b) => a[0] - b[0])) {
    if (parts.length) parts.push({ text: " + ", role: "operator", odd: false });
    parts.push({ text: String(count), role: "count", odd: true }, { text: " × ", role: "operator", odd: true }, { text: `${figure(length)}h`, role: "length", odd: true });
  }
  return parts;
}

/**
 * A week's sessions a line per length, in the cell's own words (user, 15 Dec 2026: "always keep the
 * same 1 × 2h format"): the usual ones' count alone — the usual length is said once above the
 * weeks — then each other length as "1 × 1.75h", one under another.
 */
export function cellLines(lengths: number[], usual: number): CellPart[][] {
  const lines: CellPart[][] = [[]];
  for (const part of cellParts(lengths, usual)) {
    if (part.role === "operator" && part.text.trim() === "+") lines.push([]);
    else lines[lines.length - 1].push(part);
  }
  return lines.filter((line) => line.length);
}

export function cellWords(lengths: number[], usual: number): string {
  return cellParts(lengths, usual)
    .map((part) => part.text)
    .join("");
}

/**
 * "Each session lasts 1.5 h; 1.25 h in Ramadan's weeks": a course's usual lengths, said once above
 * its strip — by row where they differ, "CM: 1.5 h · TD: 3 h" — then what they last in a period's
 * shorter weeks, by row where that differs.
 */
export function sessionsLine(strip: BriefStrip[]): string {
  const said = (length: number | null) => (length ? `${figure(length)} h` : "not set yet");
  const usual = new Map<string, string[]>();
  for (const row of strip) usual.set(said(row.usual), [...(usual.get(said(row.usual)) ?? []), rowName(row)]);
  // A class a row each (the Semester plan's): the most usual length once, then the classes apart from it.
  const placed = strip.some((row) => row.placed);
  const most = [...usual.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  const lasts =
    usual.size === 1
      ? `Each session lasts ${[...usual.keys()][0]}`
      : placed && most
        ? `Each session lasts ${most[0]}, except ${[...usual.entries()]
            .filter(([length]) => length !== most[0])
            .map(([length, labels]) => `${labels.join(", ")}: ${length}`)
            .join(" · ")}`
        : `Each session lasts: ${[...usual.entries()].map(([length, labels]) => `${labels.join(", ")}: ${length}`).join(" · ")}`;
  const periods = new Map<string, { label: string; length: number }[]>();
  for (const row of strip) for (const each of row.inShorter) periods.set(each.label, [...(periods.get(each.label) ?? []), { label: rowName(row), length: each.length }]);
  const shorter = [...periods.entries()].map(([period, rows]) =>
    new Set(rows.map((row) => row.length)).size === 1
      ? `${figure(rows[0].length)} h in ${period}'s weeks`
      : `in ${period}'s weeks ${rows.map((row) => `${row.label} ${figure(row.length)} h`).join(", ")}`,
  );
  return `${[lasts, ...shorter].join("; ")}.`;
}

/**
 * A cell's pieces side by side around `middle`, as large as `room` lets them: the count large and
 * bold, the lengths smaller and lighter, the × and + smaller still and grey.
 */
const PART_SCALE: Record<CellPart["role"], number> = { count: 1, length: 0.82, operator: 0.78 };
function drawParts(doc: JsPdf, parts: CellPart[], middle: number, y: number, room: number, exam = false, largest = 8.5) {
  // A session of another length in brown; all of an exam's week purple.
  const inkOf = (part: CellPart) => (exam ? EXAM : part.odd ? OWN : NAVY);
  const styleOf = (part: CellPart) => (part.role === "count" ? "bold" : "normal");
  const set = (part: CellPart, size: number) =>
    font(doc, size * PART_SCALE[part.role], styleOf(part), part.role === "operator" ? OPERATOR : part.role === "length" ? tint(inkOf(part), 0.22) : inkOf(part));
  const widthAt = (size: number) =>
    parts.reduce((sum, part) => {
      set(part, size);
      return sum + doc.getTextWidth(part.text);
    }, 0);
  let size = largest;
  while (size > 5 && widthAt(size) > room) size -= 0.25;
  if (widthAt(size) > room && parts.length > 1) {
    // Still too wide: how many sessions, brown when one lasts otherwise; never over the next week.
    const count = parts.filter((part) => part.role === "count").reduce((sum, part) => sum + Number(part.text), 0);
    drawParts(doc, [{ text: String(count), role: "count", odd: parts.some((part) => part.odd) }], middle, y, room, exam, largest);
    return;
  }
  let x = middle - widthAt(size) / 2;
  for (const part of parts) {
    set(part, size);
    doc.text(part.text, x, y);
    x += doc.getTextWidth(part.text);
  }
}

/** Faint lines between the weeks, so each week's cell reads on its own. */
function weekDividers(doc: JsPdf, columns: StripColumn[], y: number, height: number) {
  doc.setDrawColor(226, 230, 236);
  doc.setLineWidth(0.3);
  for (const column of columns.slice(1)) doc.line(column.x, y, column.x, y + height);
  const last = columns[columns.length - 1];
  if (last) doc.line(last.x + last.width, y, last.x + last.width, y + height);
}

/** "28.5 / 30", "28.5" without hours due: a strip row's hours, laid out and due. */
function totalWords(row: BriefStrip): string {
  return row.due ? `${figure(row.laidOut)} / ${figure(row.due)}` : figure(row.laidOut);
}
const offDue = (row: BriefStrip) => Boolean(row.due) && Math.abs(row.laidOut - (row.due ?? 0)) > 0.01;

/**
 * A strip row's name in its narrow column, whole: smaller where it is long, then on two lines —
 * a class's name ("CM 1 · Physics", 15 Dec 2026) is longer than a CM or TD, and a name is never
 * cut short with an ellipsis. A class's CRN goes under its name, in grey.
 */
function drawStripLabel(doc: JsPdf, row: BriefStrip, y: number) {
  const width = labelWidthOf(row.placed) - 2 * CELL_PAD;
  const text = printable(row.label);
  const crn = row.crn ? printable(row.crn) : "";
  if (crn) {
    let size = 7;
    font(doc, size, "bold", INK);
    while (size > 5 && doc.getTextWidth(text) > width) font(doc, (size -= 0.5), "bold", INK);
    if (doc.getTextWidth(text) <= width) {
      doc.text(text, PAGE.left + CELL_PAD, y + 6.2);
      font(doc, 5.5, "normal", SOFT);
      doc.text(crn, PAGE.left + CELL_PAD, y + 12);
      return;
    }
    // Longer than the column even small: its name over two lines, the CRN after it.
    const lines = doc.splitTextToSize(text, width) as string[];
    doc.text(lines[0], PAGE.left + CELL_PAD, y + 6.2);
    doc.text(`${lines.slice(1).join(" ")}  ${crn}`, PAGE.left + CELL_PAD, y + 12);
    return;
  }
  for (const size of [7.5, 7, 6.5]) {
    font(doc, size, "bold", INK);
    if (doc.getTextWidth(text) <= width) {
      doc.text(text, PAGE.left + CELL_PAD, y + 9);
      return;
    }
  }
  font(doc, 6, "bold", INK);
  const lines = doc.splitTextToSize(text, width) as string[];
  if (lines.length <= 2) {
    lines.forEach((line, at) => doc.text(line, PAGE.left + CELL_PAD, y + 6 + at * 6));
    return;
  }
  // Longer still: two lines at the smallest size that holds it all.
  for (let size = 5.5; size >= 4; size -= 0.5) {
    font(doc, size, "bold", INK);
    const fit = doc.splitTextToSize(text, width) as string[];
    if (fit.length <= 2 || size === 4) {
      fit.slice(0, 2).forEach((line, at) => doc.text(at === 1 && fit.length > 2 ? fit.slice(1).join(" ") : line, PAGE.left + CELL_PAD, y + 6 + at * size));
      return;
    }
  }
}

/**
 * A row with a week of sessions of several lengths — a class placed at 2 h, 1h45 and 1h30 in one
 * week (MATH-177's TD 1, 15 Dec 2026). Its weeks say each length on a line of its own, in the
 * cell, and the row is as tall as its fullest week.
 */
export function mixedRow(row: BriefStrip): boolean {
  return Object.values(row.cells).some((cell) => cellLines(cell.lengths, cell.usual).length > 1);
}

/** A strip row's height: taller for a row whose weeks say several lengths, a line each. */
export function stripRowHeight(row: BriefStrip): number {
  if (!mixedRow(row)) return STRIP_ROW;
  const most = Math.max(1, ...Object.values(row.cells).map((cell) => cellLines(cell.lengths, cell.usual).length));
  return Math.max(STRIP_ROW, 4 + most * LENGTH_LINE);
}

function drawStripRow(pen: Pen, weeks: BriefWeek[], row: BriefStrip, colors: Map<string, Rgb>) {
  const { doc } = pen;
  const height = stripRowHeight(row);
  drawStripLabel(doc, row, pen.y);
  const mixed = mixedRow(row);
  for (const column of stripColumns(weeks, colors, labelWidthOf(row.placed))) {
    columnFill(doc, column, pen.y, height);
    if (!("number" in column.week)) continue;
    const cell = row.cells[String(column.week.number)];
    const middle = column.x + column.width / 2;
    if (!cell) {
      font(doc, 7, "normal", [200, 208, 218]);
      doc.text("·", middle, pen.y + 9.5, { align: "center" });
      continue;
    }
    if (mixed) {
      // A line per length, in the cell's own words: "1", then "1 × 1.75h" (15 Dec 2026).
      const lines = cellLines(cell.lengths, cell.usual);
      const top = pen.y + (height - lines.length * LENGTH_LINE) / 2;
      lines.forEach((line, at) =>
        drawParts(doc, line, cell.exams ? middle - 2 : middle, top + (at + 1) * LENGTH_LINE - 1, column.width - (cell.exams ? 8 : 3), cell.exams > 0, 6.5),
      );
    } else {
      drawParts(doc, cellParts(cell.lengths, cell.usual), cell.exams ? middle - 2 : middle, pen.y + 9.5, column.width - (cell.exams ? 8 : 3), cell.exams > 0);
    }
    if (cell.exams) {
      font(doc, 5, "bold", EXAM);
      doc.text("E", column.x + column.width - 3.2, pen.y + 6, { align: "right" });
      doc.setDrawColor(...EXAM);
      doc.setLineWidth(0.6);
      doc.roundedRect(column.x + 1, pen.y + 1.5, column.width - 2, height - 3, 2, 2, "S");
    }
  }
  weekDividers(doc, stripColumns(weeks, colors, labelWidthOf(row.placed)), pen.y, height);
  // The row's hours against what it is due, red when they differ: the difference is not said again (15 Dec 2026).
  const off = offDue(row);
  font(doc, 7.5, off ? "bold" : "normal", off ? HARD_INK : INK);
  doc.text(`${totalWords(row)} h`, PAGE.right - CELL_PAD, pen.y + height / 2 + 2.5, { align: "right" });
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  doc.line(PAGE.left, pen.y + height, PAGE.right, pen.y + height);
  pen.y += height;
}

/**
 * "TD: 19.5 h laid out of 21 h, 1.5 h short (Ramadan's shorter sessions take 1.5 h)": a strip row
 * whose hours are not what it is due.
 */
export function offDueWords(row: BriefStrip): string {
  if (!offDue(row)) return "";
  const gap = row.laidOut - (row.due ?? 0);
  const taken = gap < 0 && row.taken.length ? ` (${row.taken.map((each) => `${each.label}'s shorter sessions take ${figure(each.hours)} h`).join(", ")})` : "";
  return `${rowName(row)}: ${figure(row.laidOut)} h ${row.placed ? "placed" : "laid out"} of ${figure(row.due ?? 0)} h, ${figure(Math.abs(gap))} h ${gap < 0 ? "short" : "over"}${taken}`;
}

/**
 * What is said under a course's weeks: exams and order, why its weeks are uneven, its lead's note.
 * A row's hours off what it is due and a week's several lengths are said on the row itself (15 Dec 2026).
 */
function courseLines(course: BriefCourse): { text: string; ink: Rgb }[] {
  return [
    ...course.lines.map((text) => ({ text, ink: text.startsWith("Weeks not") ? FAINT : text.includes(" exam in ") ? EXAM : SOFT })),
    ...(course.paceReason ? [{ text: `Why the weeks are uneven: ${course.paceReason}`, ink: SOFT }] : []),
    ...(course.leadNote ? [{ text: `Lead's note: ${course.leadNote}`, ink: SOFT }] : []),
  ];
}

/** The course's Mutualized tag, as Active courses says it: none while nobody has said. */
function mutualizedWords(mutualized: BriefCourse["mutualized"]): string {
  if (mutualized === "yes") return "Mutualized: Maths and Physics together";
  if (mutualized === "no") return "Not mutualized";
  return "";
}

function courseHeight(doc: JsPdf, course: BriefCourse, weeks: BriefWeek[]): number {
  font(doc, 7.5);
  const lines = courseLines(course).reduce((sum, line) => sum + wrap(doc, line.text, WIDTH).length, 0);
  return (
    18 +
    13 +
    course.classes.reduce((sum, entry) => sum + classRowHeight(doc, entry), 0) +
    (course.strip.length && weeks.length
      ? 6 + 12 + (wrap(doc, printable(sessionsLine(course.strip)), WIDTH).length - 1) * 9.5 + 12 + course.strip.reduce((sum, row) => sum + stripRowHeight(row), 0)
      : 0) +
    (lines ? 4 + lines * 9.5 : 0) +
    14
  );
}

function drawCourse(pen: Pen, course: BriefCourse, weeks: BriefWeek[], colors: Map<string, Rgb>) {
  const { doc } = pen;
  const height = courseHeight(doc, course, weeks);
  // A course on one page when it fits one; a longer one at least starts with its heading and a row.
  pen.need(Math.min(height, 18 + 13 + 30));
  font(doc, 10, "bold", INK);
  const title = printable(`${course.code} · ${course.title}`);
  doc.text(title, PAGE.left, pen.y + 10);
  let leadAt = PAGE.right;
  if (course.lead) {
    font(doc, 8, "normal", SOFT);
    const said = printable(`Course lead: ${course.lead}`);
    doc.text(said, PAGE.right, pen.y + 10, { align: "right" });
    leadAt -= doc.getTextWidth(said) + 10;
  }
  // The Mutualized tag beside the title, as a pill.
  const tag = mutualizedWords(course.mutualized);
  if (tag) {
    font(doc, 10, "bold");
    const x = PAGE.left + doc.getTextWidth(title) + 8;
    font(doc, 7, "bold", course.mutualized === "yes" ? ([6, 89, 102] as Rgb) : SOFT);
    const width = doc.getTextWidth(tag) + 8;
    if (x + width <= leadAt) {
      doc.setFillColor(...(course.mutualized === "yes" ? ([224, 242, 245] as Rgb) : HEAD_FILL));
      doc.roundedRect(x, pen.y + 2.5, width, 10, 3, 3, "F");
      doc.text(tag, x + 4, pen.y + 9.6);
    } else {
      doc.text(tag, PAGE.left, pen.y + 20);
      pen.y += 10;
    }
  }
  pen.y += 18;
  drawClassHeader(pen);
  for (const entry of course.classes) {
    if (pen.need(classRowHeight(doc, entry))) drawClassHeader(pen);
    drawClassRow(pen, entry);
  }
  if (course.strip.length && weeks.length) {
    pen.y += 6;
    font(doc, 7.5, "normal", SOFT);
    // Wrapped, never cut short: a row per class names many (15 Dec 2026).
    const sessions = wrap(doc, printable(sessionsLine(course.strip)), WIDTH);
    pen.need(12 + (sessions.length - 1) * 9.5 + 12 + course.strip.reduce((sum, row) => sum + stripRowHeight(row), 0));
    font(doc, 7.5, "normal", SOFT);
    sessions.forEach((line, at) => doc.text(line, PAGE.left, pen.y + 8 + at * 9.5));
    pen.y += 12 + (sessions.length - 1) * 9.5;
    drawStripHead(pen, weeks, colors, Boolean(course.placed));
    for (const row of course.strip) drawStripRow(pen, weeks, row, colors);
  }
  const said = courseLines(course);
  if (said.length) {
    pen.y += 4;
    for (const line of said) {
      font(doc, 7.5, "normal", line.ink);
      const lines = wrap(doc, line.text, WIDTH);
      pen.need(lines.length * 9.5);
      lines.forEach((each, at) => doc.text(each, PAGE.left, pen.y + 7 + at * 9.5));
      pen.y += lines.length * 9.5;
    }
  }
  pen.y += 14;
}

function band(pen: Pen, text: string) {
  const { doc } = pen;
  pen.need(22 + 60);
  doc.setFillColor(...BAND);
  doc.rect(PAGE.left, pen.y, WIDTH, 18, "F");
  font(doc, 10.5, "bold", [255, 255, 255]);
  doc.text(printable(text), PAGE.left + 6, pen.y + 12.5);
  pen.y += 26;
}

function partHeading(pen: Pen, text: string, intro: string) {
  const { doc } = pen;
  font(doc, 14, "bold", NAVY);
  doc.text(text, PAGE.left, pen.y + 12);
  pen.y += 20;
  font(doc, 8, "normal", SOFT);
  pen.y += paragraph(doc, intro, PAGE.left, pen.y + 6, WIDTH, 10.5) + 8;
}

// A teacher's week: the days across, the hours down, their blocks on it.
const CAL = { width: 236, hour: 9, labels: 26, head: 12 };

function calendarHeight(grid: Brief["grid"]): number {
  return CAL.head + (grid.lastHour - grid.firstHour) * CAL.hour;
}

function drawCalendar(doc: JsPdf, grid: Brief["grid"], blocks: BriefBlock[], x: number, y: number) {
  const days = grid.days;
  const dayWidth = (CAL.width - CAL.labels) / days.length;
  const top = y + CAL.head;
  const bottom = top + (grid.lastHour - grid.firstHour) * CAL.hour;
  const left = x + CAL.labels;
  font(doc, 6.5, "bold", SOFT);
  days.forEach((day, index) => doc.text(DAY_SHORT[day], left + index * dayWidth + dayWidth / 2, y + 8.5, { align: "center" }));
  // The hours' lines first, the blocks over them, the days' frame last.
  doc.setLineWidth(0.3);
  for (let hour = grid.firstHour; hour <= grid.lastHour; hour += 1) {
    const lineY = top + (hour - grid.firstHour) * CAL.hour;
    doc.setDrawColor(...(hour % 2 === 0 ? ([190, 198, 210] as Rgb) : ([228, 232, 238] as Rgb)));
    doc.line(left, lineY, left + days.length * dayWidth, lineY);
    if (hour % 2 === 0 && hour < grid.lastHour) {
      font(doc, 6, "normal", FAINT);
      doc.text(clockOf(hour), left - 3, lineY + 2.5, { align: "right" });
    }
  }
  for (const block of blocks) {
    const from = Math.max(block.from, grid.firstHour);
    const to = Math.min(block.to, grid.lastHour);
    if (to <= from) continue;
    for (const day of block.days) {
      const index = days.indexOf(day);
      if (index < 0) continue;
      const bx = left + index * dayWidth;
      const by = top + (from - grid.firstHour) * CAL.hour;
      const height = (to - from) * CAL.hour;
      const later = block.fromWeek !== null;
      doc.setFillColor(...(block.hard ? (later ? HARD_LIGHT : HARD) : later ? SOFT_LIGHT : SOFT_FILL));
      doc.rect(bx, by, dayWidth, height, "F");
      if (later && height >= 8) {
        font(doc, 5.5, "bold", block.hard ? HARD_INK : SOFT_INK);
        doc.text(`from wk ${block.fromWeek}`, bx + dayWidth / 2, by + 6, { align: "center" });
      }
    }
  }
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  for (let index = 0; index <= days.length; index += 1) doc.line(left + index * dayWidth, top, left + index * dayWidth, bottom);
  doc.line(left, bottom, left + days.length * dayWidth, bottom);
}

/**
 * The lines of a teacher's answer as listed beside their week: a coloured mark and its word, so
 * a black-and-white print still tells hard from soft, then when. A limit holds all semester and
 * says nothing more.
 */
type Listed = { mark: Rgb | null; word: string; ink: Rgb; text: string };
function answerList(words: TeacherWords): Listed[] {
  const weeks = (line: TeacherWords["lines"][number]) =>
    line.weeks && !line.limit ? `, ${line.weeks.charAt(0).toLowerCase()}${line.weeks.slice(1)}` : "";
  return words.lines.map((line) => {
    if (line.kind === "Hard constraint") return { mark: HARD, word: "Hard", ink: HARD_INK, text: `${line.when}${weeks(line)}` };
    if (line.kind === "Soft constraint") return { mark: SOFT_FILL, word: "Soft", ink: SOFT_INK, text: `${line.when}${weeks(line)}` };
    if (line.kind === "Nothing asked") return { mark: null, word: "", ink: SOFT, text: "Answered, with no constraints." };
    return { mark: null, word: line.kind, ink: SOFT, text: line.when };
  });
}
/** Where a listed line's words start, past its mark and its word. */
const LIST_TEXT = 38;

const LIST_X = PAGE.left + CAL.width + 16;
const LIST_WIDTH = PAGE.right - LIST_X;

function teacherHeight(doc: JsPdf, teacher: BriefTeacher, grid: Brief["grid"]): number {
  font(doc, 7.5);
  const teaches = wrap(doc, `Teaches ${teacher.classes.join(", ")}`, WIDTH).length * 9.5;
  if (!teacher.words) return 16 + teaches + 14;
  const listed = answerList(teacher.words).reduce((sum, line) => sum + wrap(doc, line.text, LIST_WIDTH - LIST_TEXT).length * 9.5 + 2, 0);
  return 16 + teaches + 6 + Math.max(calendarHeight(grid), listed) + 16;
}

function drawTeacher(pen: Pen, teacher: BriefTeacher, grid: Brief["grid"]) {
  const { doc } = pen;
  pen.need(teacherHeight(doc, teacher, grid));
  font(doc, 10, "bold", INK);
  doc.text(printable(teacher.name), PAGE.left, pen.y + 10);
  const sent = teacher.answer.startsWith("Sent") || teacher.answer.startsWith("Entered");
  font(doc, 8, "bold", sent ? ([6, 118, 71] as Rgb) : teacher.words ? OWN : FAINT);
  doc.text(printable(teacher.answer), PAGE.right, pen.y + 10, { align: "right" });
  pen.y += 16;
  font(doc, 7.5, "normal", SOFT);
  pen.y += paragraph(doc, `Teaches ${teacher.classes.join(", ")}`, PAGE.left, pen.y + 6, WIDTH, 9.5);
  if (!teacher.words) {
    pen.y += 14;
    return;
  }
  pen.y += 6;
  const top = pen.y;
  drawCalendar(doc, grid, teacher.blocks, PAGE.left, top);
  let y = top + 8;
  for (const line of answerList(teacher.words)) {
    if (line.mark) {
      doc.setFillColor(...line.mark);
      doc.rect(LIST_X, y - 5.5, 6, 6, "F");
    }
    if (line.word) {
      font(doc, 7.5, "bold", line.ink);
      doc.text(printable(line.word), LIST_X + (line.mark ? 9 : 0), y);
    }
    font(doc, 7.5, "normal", line.mark ? INK : SOFT);
    y += paragraph(doc, line.text, LIST_X + (line.word ? LIST_TEXT : 0), y, LIST_WIDTH - LIST_TEXT, 9.5) + 2;
  }
  pen.y = Math.max(top + calendarHeight(grid), y) + 16;
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.4);
  doc.line(PAGE.left, pen.y - 8, PAGE.right, pen.y - 8);
}

/** A colour for each period of the semester, in turn: its chip in the weeks and in the list. */
const PERIOD_COLORS: Rgb[] = [
  [21, 112, 239],
  [112, 65, 196],
  [3, 152, 85],
  [220, 104, 3],
  [192, 38, 211],
];
const GLANCE = { week: 40, dates: 104, row: 13, line: 10.5 };

/** A thing said on a week of the semester at a glance: a break, a period with its chip, a holiday. */
type GlanceItem = { text: string; ink: Rgb; bold: boolean; chip: Rgb | null };
type Placed = { item: GlanceItem; text: string; x: number };

/**
 * The items of a week set in lines `width` wide, left to right, 10 pt apart: one that doesn't fit
 * what is left of a line starts the next, and one longer than a line is wrapped.
 */
function glanceLines(doc: JsPdf, items: GlanceItem[], width: number): Placed[][] {
  const lines: Placed[][] = [[]];
  let x = 0;
  for (const item of items) {
    font(doc, 8, item.bold ? "bold" : "normal");
    const lead = item.chip ? 6 : 0;
    const pieces = wrap(doc, item.text, width - lead);
    pieces.forEach((text, at) => {
      const first = at === 0;
      const textWidth = doc.getTextWidth(text);
      if ((!first || x + lead + textWidth > width) && lines[lines.length - 1].length) {
        lines.push([]);
        x = 0;
      }
      // A wrapped item's next lines start under its words, past its chip.
      const placedAt = first ? x : lead;
      lines[lines.length - 1].push({ item: first ? item : { ...item, chip: null }, text, x: placedAt });
      x = placedAt + (first ? lead : 0) + textWidth + 10;
    });
  }
  return lines.filter((line) => line.length);
}

function chip(doc: JsPdf, color: Rgb, x: number, y: number) {
  doc.setFillColor(...color);
  doc.roundedRect(x, y, 3, 9, 1, 1, "F");
}

/**
 * The semester at a glance (user, 27 Nov 2026: "the semester blocks we have and all of them …
 * at the beginning"): a line saying when it starts and ends, then a row a week — its dates, a
 * break as a grey row, the periods and holidays that touch it — then each period's rules in full
 * and every holiday.
 */
function drawGlance(pen: Pen, brief: Brief) {
  const { doc } = pen;
  font(doc, 14, "bold", NAVY);
  doc.text("Semester at a glance", PAGE.left, pen.y + 12);
  pen.y += 20;
  if (brief.calendar) {
    font(doc, 9, "bold", INK);
    doc.text(printable(brief.calendar), PAGE.left, pen.y + 8);
    pen.y += 16;
  }
  if (!brief.weeks.length) {
    font(doc, 8.5, "normal", SOFT);
    doc.text("The semester's weeks are not set yet.", PAGE.left, pen.y + 8);
    pen.y += 16;
    return;
  }
  const lastDay = Math.max(...brief.grid.days);
  const dated = brief.weeks.every((week) => ("number" in week ? Boolean(week.monday) : true));
  const touches = (monday: string) =>
    brief.periods
      .map((period, index) => ({ period, color: PERIOD_COLORS[index % PERIOD_COLORS.length] }))
      .filter(({ period }) => monday && period.from <= isoPlus(monday, 6) && period.to >= monday);

  // The heading row.
  doc.setFillColor(...HEAD_FILL);
  doc.rect(PAGE.left, pen.y, WIDTH, 13, "F");
  font(doc, 7, "bold", SOFT);
  doc.text("Week", PAGE.left + CELL_PAD, pen.y + 9);
  if (dated) doc.text("Dates", PAGE.left + GLANCE.week + CELL_PAD, pen.y + 9);
  doc.text("On that week", PAGE.left + GLANCE.week + GLANCE.dates + CELL_PAD, pen.y + 9);
  pen.y += 13;

  const notesX = PAGE.left + GLANCE.week + GLANCE.dates + CELL_PAD;
  const notesWidth = PAGE.right - CELL_PAD - notesX;
  for (const week of brief.weeks) {
    const off = !("number" in week);
    const monday = off ? week.off : week.monday;
    // What is on that week — a break, the periods it falls in, its holidays — set in lines,
    // never cut (user, 8 Dec 2026: "rows in Semester at a glance may be truncated").
    const items: GlanceItem[] = [
      ...(off ? [{ text: "Break, no teaching", ink: SOFT, bold: true, chip: null }] : []),
      ...touches(monday).map(({ period, color }) => ({
        // "(shorter sessions)" on the weeks the course plans count them shorter, as the strips tint them.
        text: printable(!off && week.shorter === period.label ? `${period.label} (shorter sessions)` : period.label),
        ink: color,
        bold: true,
        chip: color,
      })),
      ...week.holidays.map((holiday) => ({ text: printable(`${holiday} (holiday)`), ink: HOLIDAY_INK, bold: false, chip: null })),
    ];
    const lines = glanceLines(doc, items, notesWidth);
    const height = Math.max(GLANCE.row, lines.length * GLANCE.line + 3);
    pen.need(height);
    if (off) {
      doc.setFillColor(...OFF_FILL);
      doc.rect(PAGE.left, pen.y, WIDTH, height, "F");
    }
    font(doc, 8, "bold", off ? SOFT : INK);
    doc.text(off ? "—" : String(week.number), PAGE.left + CELL_PAD, pen.y + 9);
    if (monday) {
      font(doc, 8, "normal", off ? SOFT : INK);
      doc.text(`${formatDayAndMonth(monday)} – ${formatDayAndMonth(isoPlus(monday, lastDay - 1))}`, PAGE.left + GLANCE.week + CELL_PAD, pen.y + 9);
    }
    lines.forEach((line, at) => {
      const y = pen.y + 9 + at * GLANCE.line;
      for (const placed of line) {
        if (placed.item.chip) chip(doc, placed.item.chip, notesX + placed.x, y - 7);
        font(doc, 8, placed.item.bold ? "bold" : "normal", placed.item.ink);
        doc.text(placed.text, notesX + placed.x + (placed.item.chip ? 6 : 0), y);
      }
    });
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.3);
    doc.line(PAGE.left, pen.y + height, PAGE.right, pen.y + height);
    pen.y += height;
  }

  // Each period's rules in full, then every holiday.
  pen.y += 10;
  font(doc, 9, "bold", INK);
  pen.need(30);
  doc.text("Periods for everybody", PAGE.left, pen.y + 8);
  pen.y += 13;
  if (!brief.periods.length) {
    font(doc, 8, "normal", SOFT);
    doc.text("None set for this semester.", PAGE.left, pen.y + 8);
    pen.y += 12;
  }
  brief.periods.forEach((period, index) => {
    const color = PERIOD_COLORS[index % PERIOD_COLORS.length];
    font(doc, 8, "normal", INK);
    const lines = wrap(doc, period.words, WIDTH - 8);
    pen.need(lines.length * 10.5);
    chip(doc, color, PAGE.left, pen.y + 1.5);
    lines.forEach((line, at) => doc.text(line, PAGE.left + 8, pen.y + 8.5 + at * 10.5));
    pen.y += lines.length * 10.5 + 2;
  });
  pen.y += 8;
  font(doc, 9, "bold", INK);
  pen.need(30);
  doc.text("Holidays", PAGE.left, pen.y + 8);
  pen.y += 13;
  font(doc, 8, "normal", brief.holidays.length ? OWN : SOFT);
  for (const holiday of brief.holidays.length ? brief.holidays : ["None set for this semester."]) {
    pen.need(10.5);
    doc.text(printable(holiday), PAGE.left, pen.y + 8.5);
    pen.y += 10.5;
  }
}

/** "weeks 3–6", "week 4", "weeks 3, 5–6": teaching weeks, those in a row as a range. */
function weeksWords(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const number of sorted) {
    const last = runs[runs.length - 1];
    if (last && number === last[1] + 1) last[1] = number;
    else runs.push([number, number]);
  }
  return `${sorted.length === 1 ? "week" : "weeks"} ${runs.map(([from, to]) => (from === to ? String(from) : `${from}–${to}`)).join(", ")}`;
}

/**
 * The warning before Part 1 (user, 8 Dec 2026: "add a warning for shorted hours before section 1
 * Courses"): each period with shorter sessions, its weeks and what each length lasts, then what
 * that does to the hours below and the courses it leaves short. Nothing without one.
 */
export function shorterWarning(brief: Brief): { title: string; lines: string[] } | null {
  const periods = brief.periods.filter((period) => period.shorter.length);
  if (!periods.length) return null;
  const short = brief.cohorts.flatMap((cohort) =>
    cohort.courses.filter((course) => course.strip.some((row) => offDue(row) && row.laidOut < (row.due ?? 0) && row.taken.length)).map((course) => course.code),
  );
  return {
    title: `Shorter sessions in ${periods.map((period) => period.label).join(" and ")}`,
    lines: [
      ...periods.map((period) => {
        const when = [period.weeks.length ? weeksWords(period.weeks) : "", `${formatDayAndMonth(period.from)} – ${formatDayAndMonth(period.to)}`];
        const lasts = period.shorter.map((each) => `a ${each.length} session lasts ${each.lasts}`).join(", ");
        return `${period.label}, ${when[0] ? `${when[0]} (${when[1]})` : when[1]}: ${lasts}.`;
      }),
      brief.weeksFrom === "plan"
        ? "In those weeks every session is that much shorter (each course below gives its usual and its shorter length above its weeks), and each class's hours count it so. Where the Semester plan doesn't make the time up in other weeks, the class is short of its hours, in red."
        : "In those weeks every session is that much shorter (each course below gives its usual and its shorter length above its weeks), and each row's hours count it so. Where the course lead didn't make the time up in other weeks, the row is short of its hours, in red.",
      // Foundation Year doesn't make the time up (9 Dec 2026): its courses' hours count those sessions in full.
      ...periods
        .flatMap(({ label, noMakeUp = [] }) =>
          noMakeUp.length
            ? [
                `No need to make up ${label}'s time for ${noMakeUp.join(", ")}: courses taken only by ${noMakeUp.length === 1 ? "that cohort" : "those cohorts"} count those sessions at their usual length.`,
              ]
            : [],
        ),
      ...(short.length ? [`Short of their hours because of it: ${[...new Set(short)].join(", ")}.`] : []),
    ],
  };
}

function drawWarning(pen: Pen, warning: { title: string; lines: string[] }) {
  const { doc } = pen;
  const inner = WIDTH - 16;
  font(doc, 8.5);
  const wrapped = warning.lines.map((line) => wrap(doc, line, inner));
  const height = 10 + 13 + wrapped.reduce((sum, lines) => sum + lines.length * 11 + 3, 0) + 6;
  pen.need(height);
  doc.setFillColor(255, 244, 229);
  doc.rect(PAGE.left, pen.y, WIDTH, height, "F");
  doc.setFillColor(220, 104, 3);
  doc.rect(PAGE.left, pen.y, 3, height, "F");
  font(doc, 9.5, "bold", [154, 52, 18]);
  doc.text(printable(warning.title), PAGE.left + 10, pen.y + 15);
  let y = pen.y + 10 + 13 + 8;
  font(doc, 8.5, "normal", INK);
  for (const lines of wrapped) {
    lines.forEach((line, at) => doc.text(line, PAGE.left + 10, y + at * 11));
    y += lines.length * 11 + 3;
  }
  pen.y += height + 14;
}

/**
 * The key to the course strips' colours (user, 8 Dec 2026: "the color coding of the table is not
 * clear to me"): each drawn as it is in the strips, then what it means.
 */
function drawKey(pen: Pen, brief: Brief, colors: Map<string, Rgb>) {
  const { doc } = pen;
  const SWATCH = { width: 34, height: 12 };
  type Key = { draw: (x: number, y: number) => void; words: string; width?: number };
  const cell = (parts: CellPart[]) => (x: number, y: number) => drawParts(doc, parts, x + SWATCH.width / 2, y + 8.5, SWATCH.width - 3);
  const keys: Key[] = [
    { draw: cell(cellParts([1.5, 1.5], 1.5)), words: "two sessions that week, of the usual length said above the strip" },
    { draw: cell(cellParts([1.5, 3], 1.5)), words: "one usual, one of 3 h", width: 44 },
    {
      draw: (x, y) => {
        drawParts(doc, cellParts([1.5], 1.5), x + SWATCH.width / 2 - 2, y + 8.5, SWATCH.width - 8, true);
        font(doc, 5, "bold", EXAM);
        doc.text("E", x + SWATCH.width - 3.2, y + 5);
        doc.setDrawColor(...EXAM);
        doc.setLineWidth(0.6);
        doc.roundedRect(x + 1, y + 0.5, SWATCH.width - 2, SWATCH.height - 1, 2, 2, "S");
      },
      words: "an exam",
    },
    {
      draw: (x, y) => {
        doc.setFillColor(...HOLIDAY_FILL);
        doc.rect(x, y, SWATCH.width, SWATCH.height, "F");
        font(doc, 7, "bold", HOLIDAY_INK);
        doc.text("10", x + SWATCH.width / 2, y + 8.5, { align: "center" });
      },
      words: "a week with a holiday",
    },
    ...brief.periods
      .filter((period) => period.shorter.length)
      .map((period) => ({
        draw: (x: number, y: number) => {
          const color = colors.get(period.label) ?? SOFT;
          doc.setFillColor(...tint(color));
          doc.rect(x, y, SWATCH.width, SWATCH.height, "F");
          doc.setFillColor(...color);
          doc.rect(x, y, SWATCH.width, 1.6, "F");
        },
        words: `${period.label}: shorter sessions`,
      })),
    ...(brief.weeks.some((week) => !("number" in week))
      ? [
          {
            draw: (x: number, y: number) => {
              doc.setFillColor(...OFF_FILL);
              doc.rect(x + SWATCH.width / 2 - OFF_WIDTH / 2, y, OFF_WIDTH, SWATCH.height, "F");
            },
            words: "a break",
          },
        ]
      : []),
    {
      draw: (x, y) => {
        font(doc, 7.5, "bold", HARD_INK);
        doc.text("28.5 / 30 h", x, y + 8.5);
      },
      width: 40,
      words: "hours laid out / due, red when they differ",
    },
  ];
  font(doc, 7, "bold", SOFT);
  doc.text("Key", PAGE.left, pen.y + 8.5);
  let x = PAGE.left + 24;
  pen.need(SWATCH.height + 4);
  for (const key of keys) {
    font(doc, 7.5, "normal", SOFT);
    const width = (key.width ?? SWATCH.width) + 4 + doc.getTextWidth(key.words);
    if (x + width > PAGE.right) {
      x = PAGE.left + 24;
      pen.y += SWATCH.height + 4;
    }
    key.draw(x, pen.y);
    font(doc, 7.5, "normal", SOFT);
    doc.text(key.words, x + (key.width ?? SWATCH.width) + 4, pen.y + 8.5);
    x += width + 14;
  }
  pen.y += SWATCH.height + 14;
}

export async function buildBriefPdf(brief: Brief): Promise<ArrayBuffer> {
  const { jsPDF } = await import("jspdf");
  // Compressed: uncompressed, a semester's plan and brief came to 2.5 MB (15 Dec 2026).
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait", compress: true });
  drawBrief(doc, brief);
  const total = doc.getNumberOfPages();
  briefFooters(doc, brief, 1, total, total);
  return doc.output("arraybuffer");
}

/**
 * The brief drawn into `doc`, from its current page on — which must be a fresh A4 page,
 * portrait. Apart from the page numbers, so it can follow the Semester plan's weeks in one file
 * (15 Dec 2026) and the numbers run through both.
 */
export function drawBrief(doc: JsPdf, brief: Brief): void {
  const pen = new Pen(doc);

  // The front: what it is, how to read it, and the weeks the strips count in.
  font(doc, 20, "bold", NAVY);
  doc.text("Timetabling brief", PAGE.left, pen.y + 16);
  pen.y += 26;
  font(doc, 11, "bold", INK);
  doc.text(printable(`${brief.semester} · ${brief.scope}`), PAGE.left, pen.y + 10);
  pen.y += 16;
  font(doc, 8, "normal", FAINT);
  doc.text(printable(`Made on ${brief.made} from Coordinator Tools.`), PAGE.left, pen.y + 8);
  pen.y += 12;
  // Where the weeks come from (15 Dec 2026): the leads' course plans, or the Semester plan.
  font(doc, 8.5, "bold", NAVY);
  doc.text(printable(weeksFromWords(brief.weeksFrom)), PAGE.left, pen.y + 8);
  pen.y += 18;
  if (brief.missing.length) {
    font(doc, 8.5, "bold", OWN);
    pen.y += paragraph(doc, `Not in this brief: the ${brief.missing.join(" and the ")}, which could not be read for this semester.`, PAGE.left, pen.y + 8, WIDTH, 11) + 6;
  }
  drawGlance(pen, brief);
  pen.y += 16;
  pen.need(80);
  font(doc, 9, "bold", INK);
  doc.text("How to read it", PAGE.left, pen.y + 8);
  pen.y += 13;
  font(doc, 8.5, "normal", INK);
  for (const line of [
    brief.weeksFrom === "plan"
      ? "Part 1 lists each course with its classes and, for each class, the weeks it is placed on the Semester plan. A line above the weeks gives the usual session length; a week then shows how many sessions it holds: 2 is two usual sessions, 1 + 1 × 3h one usual and one of 3 hours. The last column gives the hours placed over the semester against the hours due. A key at the start of Part 1 says what each colour means."
      : "Part 1 lists each course with its classes and, for each CM, TD or TP, the weeks its course lead laid out. A line above the weeks gives the usual session length; a week then shows how many sessions it holds: 2 is two usual sessions, 1 + 1 × 3h one usual and one of 3 hours. The last column gives the hours laid out over the semester against the hours due. A key at the start of Part 1 says what each colour means.",
    "Part 2 lists each teacher of those classes with what they asked. Red is a hard constraint: they can't teach then. Yellow is a soft one: they would rather not, so keep it free if possible. A lighter block starts later in the semester.",
  ]) {
    pen.y += paragraph(doc, line, PAGE.left, pen.y + 8, WIDTH, 11) + 4;
  }
  pen.y += 14;

  pen.page();
  const warning = shorterWarning(brief);
  if (warning) drawWarning(pen, warning);
  partHeading(pen, "1 · Courses", "Each cohort's courses, with what Groups & CRNs says of each class.");
  const colors = periodColors(brief);
  if (brief.cohorts.some((cohort) => cohort.courses.some((course) => course.strip.length))) drawKey(pen, brief, colors);
  if (!brief.cohorts.length) {
    font(doc, 9, "normal", SOFT);
    doc.text("No classes for this semester yet.", PAGE.left, pen.y + 8);
    pen.y += 16;
  }
  for (const cohort of brief.cohorts) {
    band(pen, cohort.name);
    for (const course of cohort.courses) drawCourse(pen, course, brief.weeks, colors);
  }

  if (brief.teachers.length) {
    pen.page();
    partHeading(pen, "2 · Teachers", "Every teacher named on the classes above, with their answer to the Timetable preferences request.");
    let x = PAGE.left;
    for (const [fill, words] of [
      [HARD, "Hard constraint: can't teach then"],
      [SOFT_FILL, "Soft constraint: would rather not, keep it free if possible"],
      [HARD_LIGHT, "Lighter: from a later week on"],
    ] as const) {
      doc.setFillColor(...fill);
      doc.rect(x, pen.y, 7, 7, "F");
      font(doc, 7.5, "normal", SOFT);
      doc.text(words, x + 10, pen.y + 6);
      x += 10 + doc.getTextWidth(words) + 16;
    }
    pen.y += 20;
    for (const teacher of brief.teachers) drawTeacher(pen, teacher, brief.grid);
  }

}

/** The brief's footer on its pages, `from` to `to`, numbered out of the whole file's `total`. */
export function briefFooters(doc: JsPdf, brief: Pick<Brief, "semester">, from: number, to: number, total: number): void {
  for (let page = from; page <= to; page += 1) {
    doc.setPage(page);
    font(doc, 6.5, "normal", FAINT);
    doc.text(printable(`Timetabling brief · ${brief.semester}`), PAGE.left, PAGE.height - 22);
    doc.text(`Page ${page} of ${total}`, PAGE.right, PAGE.height - 22, { align: "right" });
  }
}

export async function downloadBriefPdf(brief: Brief, filename: string): Promise<void> {
  const blob = new Blob([await buildBriefPdf(brief)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
