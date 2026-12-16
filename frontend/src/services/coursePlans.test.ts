import { describe, expect, it } from "vitest";

import {
  classPlanOf,
  holidayWords,
  withWeeksOff,
  paceOf,
  paceWords,
  unevenComponents,
  coursePlanDrift,
  hoursIn,
  hoursLaidOut,
  lengthWords,
  layoutWords,
  offTargetWords,
  shortenedBy,
  notMadeUpBy,
  notMadeUpCuts,
  weekLengths,
  spreadMakingUp,
  weekHours,
  planStanding,
  proposedWeeks,
  rowDrift,
  sessionsOf,
  spreadEvenly,
  type CoursePlan,
} from "@/services/coursePlans";
import type { Plan, PlanSection, PlanSeries } from "@/services/semesterPlans";

const PLAN: CoursePlan = {
  courseCode: "MATH-002",
  title: "Elements of Calculus",
  coefficient: "",
  active: true,
  components: { CM: { hours: 24, length: 1.5 }, TD: { hours: 21, length: 1.5 }, TP: { hours: null, length: null } },
  hoursUpdatedAt: "",
  hoursUpdatedBy: "",
  leadId: "valerie",
  leadName: "Valerie Le Guyon",
  leadSetAt: "",
  leadSetBy: "",
  weeks: {},
  note: "",
  answeredAt: "",
  answeredBy: "",
  answerSource: "",
};

const weeks = (from: number, to: number, count = 1) =>
  Object.fromEntries(Array.from({ length: to - from + 1 }, (_, index) => [String(from + index), count]));

const section = (over: Partial<PlanSection> = {}): PlanSection => ({
  id: "td1",
  crn: "22869",
  parentCrn: "",
  courseCode: "MATH-002",
  title: "Elements of Calculus",
  ue: "",
  component: "TD",
  programmes: ["FYS"],
  groupLabel: "TD 1",
  teacherName: "Zanin Kavazovic",
  hours: 21,
  hoursSaid: "21",
  duration: "1.5",
  places: [],
  gone: false,
  comments: "",
  position: 0,
  updatedAt: "",
  updatedBy: "",
  ...over,
});

const series = (over: Partial<PlanSeries> & Pick<PlanSeries, "id" | "weeks">): PlanSeries => ({
  sectionId: "td1",
  weekday: 2,
  startsAt: "10:00",
  endsAt: "11:30",
  room: "",
  teacherName: "",
  note: "",
  revision: 1,
  moves: [],
  createdAt: "",
  createdBy: "",
  updatedAt: "",
  updatedBy: "",
  ...over,
});

/** A plan of 15 weeks whose classes are its series' weeks, every one at its series' time. */
const planOf = (all: PlanSeries[], skipped: number[] = []): Plan => ({
  termCode: "262720",
  semesterId: "plan:262720",
  name: "Semester 2",
  weekOne: "2027-01-11",
  weeks: 15,
  without: [],
  holidays: [],
  updatedAt: "",
  updatedBy: "",
  sections: [section()],
  series: all,
  classes: all.flatMap((one) =>
    one.weeks
      .filter((week) => !skipped.includes(week))
      .map((week) => ({ ...one, seriesId: one.id, week, meetsOn: `w${week}`, moved: false })),
  ),
  skipped: [],
});

describe("spreading a target evenly", () => {
  it("turns hours into whole sessions over every week, the extra ones evenly apart", () => {
    const spread = spreadEvenly(24, 1.5, Array.from({ length: 14 }, (_, index) => index + 1));
    expect(sessionsOf(spread)).toBe(16);
    expect(Object.values(spread).filter((count) => count === 2)).toHaveLength(2);
    // Fewer sessions than weeks: some weeks go without, spread through the semester.
    const thin = spreadEvenly(15, 1.5, Array.from({ length: 14 }, (_, index) => index + 1));
    expect(sessionsOf(thin)).toBe(10);
    expect(Math.max(...Object.values(thin))).toBe(1);
    expect(thin["14"]).toBe(1);
    expect(spreadEvenly(0, 1.5, [1, 2])).toEqual({});
  });
});

describe("saying a layout", () => {
  it("names the weeks as a timetable does, and the weeks holding more", () => {
    expect(layoutWords(weeks(2, 14))).toBe("Weeks 2–14");
    expect(layoutWords({ ...weeks(1, 14), "5": 2, "9": 2 })).toBe("Weeks 1–14 · 2 in weeks 5, 9");
    expect(layoutWords(weeks(1, 3, 2))).toBe("Weeks 1–3 · 2 a week");
    expect(layoutWords({})).toBe("No weeks");
  });

  it("says where the lead's answer stands, and which components miss their target", () => {
    expect(planStanding({ ...PLAN, leadId: "" }).state).toBe("no-lead");
    expect(planStanding(PLAN).state).toBe("waiting");
    const answered = { ...PLAN, answeredAt: "2026-11-18", weeks: { CM: weeks(1, 16), TD: weeks(1, 13) } };
    expect(planStanding(answered)).toEqual({ state: "answered", offTarget: ["TD"] });
  });
});

describe("a week whose sessions last other than usual", () => {
  it("counts its own length in the hours, and is said by week", () => {
    expect(hoursLaidOut(PLAN, { CM: { "1": 1, "8": 1 } }, "CM", { CM: { "8": [3] } })).toBe(4.5);
    // Two sessions in a week, each its own length: a usual one and a three-hour exam.
    expect(hoursLaidOut(PLAN, { CM: { "8": 2 } }, "CM", { CM: { "8": [1.5, 3] } })).toBe(4.5);
    expect(lengthWords({ "8": [3], "12": [3], "2": [1], "10": [1.5, 3] })).toBe(
      "1 h in week 2 · 3 h in weeks 8, 12 · 1.5 h + 3 h in week 10",
    );
    // Fifteen sessions of 1.5 h, week 8's lasting 3 h: 24 h, the target.
    const answered = { ...PLAN, answeredAt: "x", weeks: { CM: weeks(1, 15), TD: weeks(1, 14) }, lengths: { CM: { "8": [3] } } };
    expect(planStanding(answered)).toEqual({ state: "answered", offTarget: [] });
    expect(planStanding({ ...answered, weeks: { ...answered.weeks, CM: weeks(1, 16) } }).offTarget).toEqual(["CM"]);
  });

  it("flags the week on the plan by its hours, not as a session of the wrong length", () => {
    const own = new Map([["MATH-002", { ...PLAN, weeks: { TD: weeks(2, 15) }, lengths: { TD: { "8": [3] } } }]]);
    const placed = planOf([series({ id: "s1", weeks: Array.from({ length: 14 }, (_, index) => index + 2) })]);
    const lines = coursePlanDrift(placed, own).get("td1")?.lines ?? [];
    expect(lines[0]).toBe("Course plan · TD in weeks 2–15, sessions of 1.5 h (3 h in week 8)");
    expect(lines).toEqual([lines[0], "Week 8: 1.5 h placed, 3 h planned"]);
  });
});

describe("a Groups & CRNs row against the course plan", () => {
  it("reads one number of hours, and says what differs", () => {
    expect(hoursIn("24")).toBe(24);
    expect(hoursIn("1,5 h")).toBe(1.5);
    expect(hoursIn("60CM")).toBeNull();
    expect(rowDrift({ hours: "21", duration: "2" }, PLAN.components.TD)).toEqual({ hours: "same", length: "differs" });
    expect(rowDrift({ hours: "", duration: "about 1h" }, PLAN.components.TD)).toEqual({ hours: "unsaid", length: "unreadable" });
  });
});

describe("the Semester plan and the course plan", () => {
  const laid = new Map([["MATH-002", { ...PLAN, weeks: { TD: weeks(2, 15) } }]]);

  it("proposes the weeks the course plan still has sessions for", () => {
    const empty = planOf([]);
    expect(proposedWeeks(empty, section(), { component: "TD", hours: 21, length: 1.5, weeks: weeks(2, 15), lengths: {} })).toEqual(
      Array.from({ length: 14 }, (_, index) => index + 2),
    );
    // Two a week in week 5: a second series is proposed week 5 alone.
    const twice = { component: "TD" as const, hours: 22.5, length: 1.5, weeks: { ...weeks(2, 15), "5": 2 }, lengths: {} };
    const one = planOf([series({ id: "s1", weeks: Array.from({ length: 14 }, (_, index) => index + 2) })]);
    expect(proposedWeeks(one, section(), twice)).toEqual([5]);
    // The series being changed does not count against itself.
    expect(proposedWeeks(one, section(), twice, "s1")).toHaveLength(14);
    // Nothing laid out: nothing proposed, the plan's own default stands.
    expect(proposedWeeks(empty, section(), { component: "TD", hours: 21, length: 1.5, weeks: {}, lengths: {} })).toBeNull();
  });

  it("flags nothing for a class that keeps to its course plan, or has no series yet", () => {
    expect(coursePlanDrift(planOf([]), laid).size).toBe(0);
    const kept = planOf([series({ id: "s1", weeks: Array.from({ length: 14 }, (_, index) => index + 2) })]);
    expect(coursePlanDrift(kept, laid).size).toBe(0);
  });

  it("flags other weeks, missing weeks, a week a holiday took, and a different length", () => {
    const off = planOf(
      [series({ id: "s1", weeks: Array.from({ length: 12 }, (_, index) => index + 1), endsAt: "12:00" })],
      [7],
    );
    const lines = coursePlanDrift(off, laid).get("td1")?.lines ?? [];
    expect(lines[0]).toBe("Course plan · TD in weeks 2–15, sessions of 1.5 h");
    expect(lines).toContain("Sessions of 2 h, not 1.5 h");
    expect(lines).toContain("Meets in week 1, which the course plan leaves free");
    // Week 7's class fell on a holiday: it counts as not placed.
    expect(lines).toContain("Nothing placed in weeks 7, 13–15");
    expect(lines.some((line) => line.startsWith("Week 2: 2 h placed, 1.5 h planned"))).toBe(true);
  });

  it("leaves a class alone whose component the course has no hours for", () => {
    const tp = planOf([series({ id: "s1", weeks: [1] })]);
    tp.sections = [section({ component: "TP" })];
    expect(coursePlanDrift(tp, laid).size).toBe(0);
  });
});

describe("an even pace over the semester (23 Nov 2026)", () => {
  const plan = (hours: number, length = 1.5) => ({
    components: { CM: { hours, length }, TD: { hours: null, length: null }, TP: { hours: null, length: null } },
  });
  const weeksOf = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  const layout = (byWeek: Record<string, number>) => ({ CM: byWeek });
  const run = (from: number, to: number, each: number) =>
    Object.fromEntries(weeksOf(to).filter((week) => week >= from).map((week) => [String(week), each]));

  it("never calls an even spread uneven, however few or many sessions", () => {
    for (const count of [4, 14, 15, 17]) {
      for (let sessions = 1; sessions <= 60; sessions += 1) {
        const weeks = weeksOf(count);
        const even = spreadEvenly(sessions * 1.5, 1.5, weeks);
        expect(paceOf(plan(sessions * 1.5), layout(even), {}, "CM", weeks)?.state, `${sessions} over ${count}`).toBe("even");
      }
    }
  });

  it("calls lectures bunched up front ahead, and says by how much", () => {
    // MATH-002: 60 h of 1.5 h lectures over 17 weeks, four a week from week 1 until done.
    const weeks = weeksOf(17);
    const pace = paceOf(plan(60), layout(run(1, 10, 4)), {}, "CM", weeks);
    expect(pace?.state).toBe("ahead");
    // Widest at week 10, when all 60 h are done and an even pace has done 35.3 h.
    expect(paceWords(pace!)).toBe("Too many sessions in weeks 1\u2060–\u206010");
    expect(pace?.usual).toBe("2–3 sessions a week");
    // Off pace from week 3, more than two even weeks (7.1 h) ahead, until week 15 catches up.
    expect(pace?.weeks.filter((week) => week.off).map((week) => week.week)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });

  it("lets a course start or end a couple of weeks late or early, but not four", () => {
    const weeks = weeksOf(17);
    // TD from week 3, evenly over the fifteen weeks left: 30 sessions, two a week.
    expect(paceOf(plan(45), layout(run(3, 17, 2)), {}, "CM", weeks)?.state).toBe("even");
    // Done by week 15, two weeks early.
    expect(paceOf(plan(45), layout(run(1, 15, 2)), {}, "CM", weeks)?.state).toBe("even");
    // Done by week 13: four weeks early.
    expect(paceOf(plan(39), layout(run(1, 13, 2)), {}, "CM", weeks)?.state).toBe("ahead");
    // Nothing until week 6: behind.
    const late = paceOf(plan(36), layout(run(6, 17, 2)), {}, "CM", weeks);
    expect(late?.state).toBe("behind");
    expect(paceWords(late!)).toMatch(/^Too few sessions in weeks 1\u2060–\u2060\d+$/);
  });

  it("guides an empty row with an even pace in sessions", () => {
    expect(paceWords(paceOf(plan(60), {}, {}, "CM", weeksOf(17))!)).toBe("Aim for 2–3 sessions a week");
    expect(paceOf(plan(7.5, 1.5), {}, {}, "CM", weeksOf(17))?.usual).toBe("1 session every 3–4 weeks");
    expect(paceOf(plan(15, 1.5), {}, {}, "CM", weeksOf(14))?.usual).toBe("1 session most weeks");
    expect(paceOf(plan(42, 1.5), {}, {}, "CM", weeksOf(14))?.usual).toBe("2 sessions a week");
  });

  it("names a course's uneven components", () => {
    const course = { ...plan(6), weeks: { CM: { "1": 4 } }, lengths: {} };
    expect(unevenComponents(course, weeksOf(4))).toEqual(["CM"]);
    expect(unevenComponents({ ...course, weeks: { CM: { "1": 1, "2": 1, "3": 1, "4": 1 } } }, weeksOf(4))).toEqual([]);
  });
});

describe("a class placed on the Semester plan, from an unevenly laid-out course", () => {
  it("carries how far off an even pace its lead's weeks are, and why", () => {
    // 14 TD sessions crammed into the first seven of fourteen weeks, two a week.
    const crammed = { ...PLAN, weeks: { TD: weeks(1, 7, 2) }, paceReason: "Labs before the mid-term" };
    const byCode = new Map([["MATH-002", crammed]]);
    const placed = classPlanOf(section(), byCode, Array.from({ length: 14 }, (_, index) => index + 1));
    expect(placed?.uneven).toEqual({
      words: "Too many sessions in weeks 1\u2060–\u20607",
      reason: "Labs before the mid-term",
    });
    // Without the teaching weeks, nothing is said; spread evenly, nothing either.
    expect(classPlanOf(section(), byCode)?.uneven).toBeUndefined();
    const even = new Map([["MATH-002", { ...PLAN, weeks: { TD: weeks(1, 14, 1) } }]]);
    expect(classPlanOf(section(), even, Array.from({ length: 14 }, (_, index) => index + 1))?.uneven).toBeNull();
  });
});

describe("holidays and weeks off in a week-by-week view (24 Nov 2026)", () => {
  it("says a week's holiday, and that there is no class that day", () => {
    expect(holidayWords({ week: 7, monday: "2027-03-08", holidays: [{ date: "2027-03-10", label: "Eid al-Fitr" }] })).toBe(
      "Week 7 has a holiday (Wed 10 Mar, Eid al-Fitr): no class that day.",
    );
    expect(
      holidayWords({
        week: 7,
        monday: "2027-03-08",
        holidays: [
          { date: "2027-03-09", label: "Eid al-Fitr" },
          { date: "2027-03-10", label: "Eid al-Fitr" },
          { date: "2027-03-11", label: "" },
        ],
      }),
    ).toBe("Week 7 has holidays (Tue 9 Mar, Wed 10 Mar and Thu 11 Mar, Eid al-Fitr): no class those days.");
  });

  it("puts each week off between two teaching weeks, by its Monday, and none where Week 1 is not set", () => {
    const week = (number: number, monday: string) => ({ week: number, monday, holidays: [] });
    const columns = withWeeksOff([week(1, "2027-03-22"), week(2, "2027-03-29"), week(3, "2027-04-19")]);
    expect(columns.map((column) => (column.week ? column.week.week : column.off))).toEqual([1, 2, "2027-04-05", "2027-04-12", 3]);
    expect(withWeeksOff([week(1, ""), week(2, "")]).map((column) => column.week?.week)).toEqual([1, 2]);
  });
});

describe("a group taught in parts, each part laid out on its own (25 Nov 2026)", () => {
  /** Algebra 2: every CM group taught 30 h by one teacher, then 15 h by another. */
  const SPLIT: CoursePlan = {
    ...PLAN,
    courseCode: "MATH-233",
    components: { CM: { hours: 45, length: 2, split: "all" }, TD: { hours: 21, length: 1.5, split: "" }, TP: { hours: null, length: null } },
    parts: {
      "CM:1": { hours: 30, length: 2, teachers: ["Sudarshan Shinde"], groups: ["CM Mathematics"], crns: ["23904"] },
      "CM:2": { hours: 15, length: 2, teachers: ["Grace Younes"], groups: ["CM Mathematics"], crns: ["23905"] },
    },
  };
  const FOURTEEN = Array.from({ length: 14 }, (_, index) => index + 1);

  it("lays the parts out as rows, and the component as one only where some group is taught whole", async () => {
    const { rowsOf } = await import("@/services/coursePlans");
    expect(rowsOf(SPLIT).map((row) => [row.key, row.teachers.join(", ")])).toEqual([
      ["CM:1", "Sudarshan Shinde"],
      ["CM:2", "Grace Younes"],
      ["TD", ""],
    ]);
    const some = { ...SPLIT, components: { ...SPLIT.components, CM: { ...SPLIT.components.CM, split: "some" as const } } };
    expect(rowsOf(some).map((row) => row.key)).toEqual(["CM", "CM:1", "CM:2", "TD"]);
  });

  it("spreads each part over the whole semester, interspersed with the others", async () => {
    const { spreadRows } = await import("@/services/coursePlans");
    const spread = spreadRows(SPLIT, FOURTEEN);
    expect(hoursLaidOut(SPLIT, spread, "CM:1")).toBe(30);
    expect(hoursLaidOut(SPLIT, spread, "CM:2")).toBe(16);
    // Both teachers through the term: each part's first week early on, its last near the end.
    for (const key of ["CM:1", "CM:2"] as const) {
      const used = Object.keys(spread[key] ?? {}).map(Number);
      expect(Math.min(...used)).toBeLessThanOrEqual(2);
      expect(Math.max(...used)).toBe(14);
    }
  });

  it("measures a part's pace between its first and last week, so a second half is even", () => {
    const laid = { ...SPLIT, weeks: { "CM:1": weeks(1, 10), "CM:2": weeks(11, 14, 2) } };
    expect(paceOf(laid, laid.weeks, {}, "CM:2", FOURTEEN)?.state).toBe("even");
    expect(unevenComponents(laid, FOURTEEN)).toEqual([]);
    // Off its hours, a part says so by its own name.
    expect(planStanding({ ...laid, answeredAt: "now" }).offTarget).toEqual(["CM:1", "CM:2", "TD"]);
  });

  it("gives a part's CRN on the Semester plan that part's weeks", () => {
    const laid = { ...SPLIT, weeks: { "CM:1": weeks(1, 10), "CM:2": weeks(11, 14) } };
    const byCode = new Map([["MATH-233", laid]]);
    const second = classPlanOf(section({ courseCode: "MATH-233", component: "CM", crn: "23905" }), byCode);
    expect(second && { part: second.part, hours: second.hours, weeks: second.weeks }).toEqual({ part: 2, hours: 15, weeks: weeks(11, 14) });
    expect(classPlanOf(section({ courseCode: "MATH-233", component: "CM", crn: "23904" }), byCode)?.part).toBe(1);
  });

  it("names a part's groups where the parts don't hold the same ones (9 Dec 2026)", async () => {
    // MATH-177: TD 3, taught 35 h in one stretch, is laid out with part 1 of TD 1 and TD 2.
    const { rowsOf } = await import("@/services/coursePlans");
    const td = {
      ...SPLIT,
      components: { CM: { hours: null, length: null }, TD: { hours: 65, length: 2, split: "all" as const }, TP: { hours: null, length: null } },
      parts: {
        "TD:1": { hours: 35, length: 2, teachers: [], groups: ["TD 1", "TD 2", "TD 3"], crns: ["23695", "23696", "24106"] },
        "TD:2": { hours: 30, length: 2, teachers: [], groups: ["TD 1", "TD 2"], crns: ["23697", "23698"] },
      },
    };
    expect(rowsOf(td).map((row) => [row.key, row.groups])).toEqual([
      ["TD:1", ["TD 1", "TD 2", "TD 3"]],
      ["TD:2", ["TD 1", "TD 2"]],
    ]);
    // TD 3's classes on the Semester plan read part 1's weeks.
    const byCode = new Map([["MATH-233", { ...td, weeks: { "TD:1": weeks(1, 14) } }]]);
    expect(classPlanOf(section({ courseCode: "MATH-233", component: "TD", crn: "24106" }), byCode)?.part).toBe(1);
    // Parts of the same groups say only who teaches them.
    expect(rowsOf(SPLIT).every((row) => row.groups === undefined)).toBe(true);
  });
});

describe("a period with shorter sessions, Ramadan (7 Dec 2026)", () => {
  // Weeks 3 to 6 are Ramadan's: the CM's 1h30 lasts 1h15 there; the TD's 2h isn't a length it cuts.
  const RAMADAN = { label: "Ramadan", cuts: [{ length: 1.5, cut: 0.25 }] };
  const teaching = Array.from({ length: 15 }, (_, index) => ({
    week: index + 1,
    ...(index + 1 >= 3 && index + 1 <= 6 ? { shorter: RAMADAN } : {}),
  }));
  const shorter = { CM: { "3": 1.25, "4": 1.25, "5": 1.25, "6": 1.25 } };
  const course: CoursePlan = {
    ...PLAN,
    components: { CM: { hours: 24, length: 1.5 }, TD: { hours: 20, length: 2 }, TP: { hours: null, length: null } },
    shorter,
    weeks: { CM: weeks(1, 15) },
  };

  it("counts a usual session in its weeks at the shorter length, and keeps a length the lead gave", () => {
    expect(weekHours(course, {}, "CM", 3, 2)).toBe(2.5);
    expect(weekHours(course, {}, "CM", 7, 2)).toBe(3);
    // A three-hour exam stays three hours; the usual session beside it is still shortened.
    expect(weekHours(course, { CM: { "4": [1.5, 3] } }, "CM", 4, 2)).toBe(4.25);
    // 15 sessions of 1h30 are 22.5 h; 4 of them a quarter of an hour shorter take 1 h off.
    expect(hoursLaidOut(course, course.weeks, "CM", {})).toBe(21.5);
    expect(shortenedBy(course, course.weeks, "CM", {}, teaching)).toEqual([{ label: "Ramadan", hours: 1, weeks: [3, 4, 5, 6] }]);
    expect(shortenedBy(course, { TD: weeks(1, 10) }, "TD", {}, teaching)).toEqual([]);
  });

  it("says by how much a laid-out course is short, and what Ramadan takes of it", () => {
    // 16 sessions of 1h30, the 24 h set, laid out before Ramadan was: 1 h short now.
    const answered = { ...course, weeks: { CM: { ...weeks(1, 15), "7": 2 }, TD: weeks(1, 10) }, answeredAt: "2026-12-01" };
    expect(planStanding(answered).offTarget).toEqual(["CM"]);
    expect(offTargetWords(answered, teaching)).toEqual(["CM 1 h short (Ramadan takes 1 h)"]);
  });

  it("spreads a row evenly with the time Ramadan takes made up in other weeks, as far as whole sessions go", () => {
    const every = teaching.map((week) => week.week);
    // 48 h of 1h30 is 32 sessions; Ramadan takes 2 h of them: one more session fits, 0.5 h is the lead's.
    const twice = { ...course, components: { ...course.components, CM: { hours: 48, length: 1.5 } } };
    const spread = spreadMakingUp(twice, "CM", every);
    expect(Object.values(spread).reduce((sum, count) => sum + count, 0)).toBe(33);
    expect([3, 4, 5, 6].map((week) => spread[String(week)])).toEqual([2, 2, 2, 2]);
    expect(hoursLaidOut(twice, { CM: spread }, "CM")).toBe(47.5);
    // 24 h: Ramadan takes 1 h, less than a session: nothing added, never more than the 24 h.
    expect(spreadMakingUp(course, "CM", every)).toEqual(spreadEvenly(24, 1.5, every));
    // Without Ramadan, the even spread as before.
    expect(spreadMakingUp({ ...course, shorter: {} }, "CM", teaching.map((week) => week.week))).toEqual(
      spreadEvenly(24, 1.5, teaching.map((week) => week.week)),
    );
  });

  it("asks nothing made up of a course whose cohorts Ramadan excuses, FYS (9 Dec 2026)", () => {
    const fys = { ...course, notMadeUp: [{ label: "Ramadan", weeks: [3, 4, 5, 6], for: ["FYS"] }] };
    // Its sessions still last 1h15 in Ramadan, as the grid and the brief show them ...
    expect(weekLengths(fys, {}, "CM", 3, 2)).toEqual([1.25, 1.25]);
    // ... but they count at 1h30 towards its 24 h: nothing short, nothing to make up.
    expect(weekHours(fys, {}, "CM", 3, 2)).toBe(3);
    expect(hoursLaidOut(fys, fys.weeks, "CM", {})).toBe(22.5);
    expect(shortenedBy(fys, fys.weeks, "CM", {}, teaching)).toEqual([]);
    expect(notMadeUpBy(fys, fys.weeks, "CM", {}, teaching)).toEqual([{ label: "Ramadan", hours: 1, weeks: [3, 4, 5, 6], for: ["FYS"] }]);
    const answered = { ...fys, weeks: { CM: { ...weeks(1, 15), "7": 2 }, TD: weeks(1, 10) }, answeredAt: "2026-12-01" };
    expect(planStanding(answered).offTarget).toEqual([]);
    expect(offTargetWords(answered, teaching)).toEqual([]);
    // Spread evenly, no session is added to make up for Ramadan.
    const twice = { ...fys, components: { ...fys.components, CM: { hours: 48, length: 1.5 } } };
    const every = teaching.map((week) => week.week);
    expect(spreadMakingUp(twice, "CM", every)).toEqual(spreadEvenly(48, 1.5, every));
  });

  it("flags nothing for a class the Semester plan shortens as the course plan does", () => {
    const laid = new Map([["MATH-002", { ...PLAN, shorter: { TD: { "3": 1.25 } }, weeks: { TD: weeks(2, 4) } }]]);
    const plan = planOf([series({ id: "s1", weeks: [2, 3, 4] })]);
    // Week 3's class, in Ramadan, ends at 11:15 rather than 11:30.
    plan.classes = plan.classes.map((entry) =>
      entry.week === 3 ? { ...entry, endsAt: "11:15", shortened: { label: "Ramadan", minutes: 15, endsAt: "11:30" } } : entry,
    );
    expect(coursePlanDrift(plan, laid).size).toBe(0);
    // A week the course plan counts in Ramadan but whose class the Semester plan doesn't shorten
    // (Ramadan starting on the Wednesday after a Tuesday class): compared as the series has it.
    const partial = planOf([series({ id: "s1", weeks: [2, 3, 4] })]);
    expect(coursePlanDrift(partial, laid).size).toBe(0);
  });

  it("takes off a class's total to place what Ramadan cuts, only where its course needn't make it up (16 Dec 2026)", () => {
    const plan = planOf([series({ id: "s1", weeks: [2, 3, 4, 5] })]);
    // Weeks 3 and 4 in Ramadan: 15 minutes off each; week 5's class was shortened by another period.
    plan.classes = plan.classes.map((entry) =>
      entry.week === 3 || entry.week === 4
        ? { ...entry, endsAt: "11:15", shortened: { label: "Ramadan", minutes: 15, endsAt: "11:30", icon: "moon-star" } }
        : entry.week === 5
          ? { ...entry, endsAt: "11:20", shortened: { label: "Exam week", minutes: 10, endsAt: "11:30" } }
          : entry,
    );
    const owed = new Map([["MATH-002", { ...PLAN }]]);
    expect(notMadeUpCuts(plan, owed).size).toBe(0);
    const excused = new Map([["MATH-002", { ...PLAN, notMadeUp: [{ label: "Ramadan", weeks: [3, 4, 5, 6], for: ["FYS", "L1"] }] }]]);
    expect(notMadeUpCuts(plan, excused).get("td1")).toEqual({ hours: 0.5, label: "Ramadan", icon: "moon-star", for: ["FYS", "L1"] });
    // A class of a course with no plan: nothing known to excuse it.
    expect(notMadeUpCuts(plan, new Map()).size).toBe(0);
  });
});
