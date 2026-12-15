import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { pdfText } from "@/services/pdfText.testing";

import { buildCards, parentsOf } from "@/services/courseCards";
import type { CoursePlan, CoursePlanSemester } from "@/services/coursePlans";
import type { ActiveCrn } from "@/services/portalLists";
import { EMPTY_REQUEST, EMPTY_SECTION, type CohortCatalogue } from "@/services/studentDatabase";
import type { WishSemester, Wishes } from "@/services/teacherWishes";
import type { Plan } from "@/services/semesterPlans";
import { briefOf, buildBriefPdf, cellLines, cellParts, cellWords, mixedRow, offDueWords, printable, rowName, sessionsLine, shorterWarning, stripRowHeight } from "@/services/timetableBrief";
import { buildBriefWorkbook } from "@/services/timetableBriefWorkbook";
import { requestSheets } from "@/services/timetableExport";

const answer = (over: Partial<Wishes> = {}): Wishes => ({
  status: "submitted",
  blocks: [
    { id: "b1", kind: "constraint", days: [1], from: 8, to: 10, repeat: "all", week: "", comment: "My child's school run" },
    { id: "b2", kind: "preference", days: [5], from: 8, to: 18, repeat: "all", week: "", comment: "" },
    { id: "b3", kind: "constraint", days: [3], from: 14, to: 16, repeat: "from", week: "2027-02-22", comment: "Hospital" },
    { id: "b4", kind: "constraint", days: [2], from: 8, to: 18, repeat: "once", week: "2027-03-01", comment: "" },
  ],
  limits: { maxDays: 3, maxInRow: 4 },
  limitKinds: { maxDays: "constraint" },
  comments: { maxDays: "I live far away" },
  needs: "PC room",
  note: "Happy to teach late.",
  lines: [],
  overCapReason: "",
  source: "invitation",
  submittedAt: "2026-11-20T09:00:00Z",
  updatedAt: "2026-11-20T09:00:00Z",
  updatedBy: "",
  ...over,
});

const WISHES: WishSemester = {
  collection: { termCode: "262720", deadline: "", message: "", days: [1, 2, 3, 4, 5], firstHour: 8, lastHour: 18, mustQuota: 0, cantCap: 12, openedAt: "", openedBy: "" },
  calendar: { weekOne: "2027-01-25", weeks: 14, without: ["2027-04-05"], holidays: [] },
  teachers: [
    { teacherId: "t-omar", name: "Omar El Dakkak", email: "", wishes: answer() },
    { teacherId: "t-new", name: "Nadia New", email: "", wishes: null },
  ],
};

const PLAN = {
  courseCode: "MATH-233",
  leadName: "Omar El Dakkak",
  components: {
    CM: { hours: 45, length: 1.5, split: "all" },
    TD: { hours: 21, length: 1.5 },
    TP: { hours: null, length: null },
  },
  parts: {
    "CM:1": { hours: 30, length: 1.5, teachers: ["Omar El Dakkak"], groups: ["CM A"], crns: ["31001"] },
    "CM:2": { hours: 15, length: 1.5, teachers: ["Nadia New"], groups: ["CM A"], crns: ["31002"] },
  },
  weeks: {
    "CM:1": { "1": 2, "2": 2, "3": 2, "4": 2, "5": 2, "6": 2, "7": 2, "8": 2, "9": 2, "10": 2 },
    "CM:2": { "11": 2, "12": 2, "13": 2, "14": 2, "10": 1 },
    TD: { "2": 1, "3": 1, "4": 1, "5": 1, "6": 1, "7": 1, "8": 2, "9": 1, "10": 1, "11": 1, "12": 1, "13": 1 },
  },
  // Ramadan's weeks 3 to 6: a 1.5 h session lasts 1.25 h, as the server works it out.
  shorter: {
    "CM:1": { "3": 1.25, "4": 1.25, "5": 1.25, "6": 1.25 },
    TD: { "3": 1.25, "4": 1.25, "5": 1.25, "6": 1.25 },
  },
  lengths: { TD: { "8": [1.5, 3] } },
  exams: { TD: { "8": [2] } },
  cmFirst: true,
  tdBeforeTp: false,
  note: "Week 8 holds the midterm.",
  paceReason: "CM first, to prepare for the TDs",
} as unknown as CoursePlan;

// The Semester plan's settings: Week 1, 14 weeks, a break on 5 Apr, a holiday, Ramadan.
const PLAN_SETTINGS = {
  weekOne: "2027-01-25",
  weeks: 14,
  without: ["2027-04-05"],
  holidays: [{ date: "2027-03-31", label: "Eid al-Fitr" }],
  periods: [
    {
      label: "Ramadan", from: "2027-02-08", to: "2027-03-09", days: [1, 2, 3, 4, 5], endsBy: "15:00", longest: 90, blockFrom: "", blockTo: "", dailyMax: null,
      shorter: [{ length: 180, cut: 30 }, { length: 90, cut: 15 }],
    },
  ],
} as unknown as Plan;

const mondays = ["2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22", "2027-03-01", "2027-03-08", "2027-03-15", "2027-03-22", "2027-03-29", "2027-04-12", "2027-04-19", "2027-04-26", "2027-05-03"];
const PLANS: CoursePlanSemester = {
  termCode: "262720",
  weeks: mondays.map((monday, index) => ({
    week: index + 1,
    monday,
    holidays: index === 9 ? [{ date: "2027-03-31", label: "Eid al-Fitr" }] : [],
    ...(index >= 2 && index <= 5 ? { shorter: { label: "Ramadan", cuts: [{ length: 1.5, cut: 0.25 }, { length: 3, cut: 0.5 }] } } : {}),
  })),
  courses: [PLAN],
};

const L2: CohortCatalogue = {
  cohort: { id: "c2", name: "L2-S4", term: "2026-27" },
  scopes: [
    {
      id: "s-cm", code: "CM", name: "Lectures", note: "", termId: "term-2", kind: "shared", parentScopeId: "", openToAll: false,
      courses: [{ id: "cm-alg", code: "MATH-233", name: "Algebra 2", component: "CM", request: EMPTY_REQUEST }],
      groups: [
        { id: "cm-a", label: "A", capacity: 60, note: "", parentGroupId: "", assigned: 55, crns: { "cm-alg": { ...EMPTY_SECTION, crn: "31001", teacherId: "t-omar", hours: "30", duration: "1.5", comments: "Mutualized with Physics" } } },
      ],
    },
    {
      id: "s-td", code: "TD", name: "Tutorials", note: "", termId: "term-2", kind: "shared", parentScopeId: "", openToAll: false,
      courses: [{ id: "td-alg", code: "MATH-233", name: "Algebra 2", component: "TD", request: EMPTY_REQUEST }],
      groups: [
        { id: "td-1", label: "1", capacity: 30, note: "", parentGroupId: "", assigned: 28, crns: { "td-alg": { ...EMPTY_SECTION, crn: "31010", teacherId: "t-omar", hours: "21", duration: "1.5", roomPref: "B4", constraints: "In parallel with TD 2" } } },
        { id: "td-2", label: "2", capacity: 30, note: "", parentGroupId: "", assigned: 27, crns: { "td-alg": { ...EMPTY_SECTION, crn: "31011", teacherId: "t-new", hours: "21", duration: "Classroom" } } },
        { id: "td-3", label: "3", capacity: 30, note: "", parentGroupId: "", assigned: 0, crns: { "td-alg": { ...EMPTY_SECTION, crn: "31012", teacher: "TBD", retired: true } } },
      ],
    },
    {
      id: "s-ph", code: "TD", name: "Physics tutorials", note: "", termId: "term-2", kind: "shared", parentScopeId: "", openToAll: false,
      courses: [{ id: "ph", code: "PHYS-222", name: "Waves and Optics", component: "TD", request: EMPTY_REQUEST }],
      groups: [
        { id: "ph-1", label: "1", capacity: 30, note: "", parentGroupId: "", assigned: 22, crns: { ph: { ...EMPTY_SECTION, crn: "", teacher: "", hours: "18", duration: "2", sessionsPerWeek: "1 session - weeks 2 to 10" } } },
      ],
    },
  ],
};

const termName = () => "Semester 2 2026-27";
const nameOf = (id: string) => ({ "t-omar": "Omar El Dakkak", "t-new": "Nadia New" })[id] ?? "";
const ACTIVE = [
  { id: "a1", courseCode: "MATH-233", title: "Algebra 2", ue: "", mutualized: "yes" as const, addedAt: "", addedBy: "", crnCount: 0, portalCrnCount: 0, termCount: 1, lastTerm: "262720", portalParentCrn: "" },
  { id: "a2", courseCode: "PHYS-222", title: "Waves and Optics", ue: "", mutualized: "no" as const, addedAt: "", addedBy: "", crnCount: 0, portalCrnCount: 0, termCount: 1, lastTerm: "262720", portalParentCrn: "" },
];
const sheets = () =>
  requestSheets(buildCards([L2], termName, ACTIVE, parentsOf([] as ActiveCrn[], {})), "term-2", termName(), () => "L2", nameOf, () => ({ name: "L2-S4" }));
const brief = () =>
  briefOf({ sheets: sheets(), semester: "Semester 2 2026-27", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan: PLAN_SETTINGS, made: new Date("2026-11-27T08:00:00Z") });

describe("the timetabling brief", () => {
  it("groups each cohort's classes by course, without the retired ones, with what was typed beside each", () => {
    const [cohort] = brief().cohorts;
    expect(cohort.name).toBe("L2-S4");
    expect(cohort.courses.map((course) => [course.code, course.title, course.lead])).toEqual([
      ["MATH-233", "Algebra 2", "Omar El Dakkak"],
      ["PHYS-222", "Waves and Optics", ""],
    ]);
    const [algebra] = cohort.courses;
    expect(algebra.classes.map((entry) => [entry.label, entry.crn, entry.teacher])).toEqual([
      ["CM A", "31001", "Omar El Dakkak"],
      ["TD 1", "31010", "Omar El Dakkak"],
      ["TD 2", "31011", "Nadia New"],
    ]);
    expect(algebra.classes[1].notes).toBe("Room: B4 · In parallel with TD 2");
    // A row with no length of its own takes its course's, for its component.
    expect(brief().cohorts[0].courses[0].classes.map((entry) => entry.length)).toEqual(["1.5", "1.5", "1.5"]);
  });

  it("draws the lead's weeks row by row, with the exams, the order and the sessions lasting otherwise", () => {
    const [algebra, waves] = brief().cohorts[0].courses;
    expect(algebra.strip.map((row) => [row.label, row.hours])).toEqual([
      ["CM part 1", "30 h"],
      ["CM part 2", "15 h"],
      ["TD", "21 h a group"],
    ]);
    // Each row's hours laid out against its hours due, and what Ramadan's shorter sessions take.
    expect(algebra.strip.map((row) => [row.laidOut, row.due, row.taken])).toEqual([
      [28, 30, [{ label: "Ramadan", hours: 2 }]],
      [13.5, 15, []],
      [20, 21, [{ label: "Ramadan", hours: 1 }]],
    ]);
    expect(algebra.strip.map(offDueWords)).toEqual([
      "CM part 1: 28 h laid out of 30 h, 2 h short (Ramadan's shorter sessions take 2 h)",
      "CM part 2: 13.5 h laid out of 15 h, 1.5 h short",
      "TD: 20 h laid out of 21 h, 1 h short (Ramadan's shorter sessions take 1 h)",
    ]);
    // A week of Ramadan counts its sessions shorter.
    expect(algebra.strip[0].cells["3"]).toEqual({ lengths: [1.25, 1.25], exams: 0, own: false, usual: 1.25 });
    // Each week its sessions with their lengths: week 8's second TD is the 3-hour exam.
    expect(algebra.strip[2].cells["8"]).toEqual({ lengths: [1.5, 3], exams: 1, own: true, usual: 1.5 });
    expect(algebra.strip[0].cells["1"]).toEqual({ lengths: [1.5, 1.5], exams: 0, own: false, usual: 1.5 });
    expect(algebra.lines).toEqual(["TD exam in week 8 (2nd session, 3 h)", "In a week with both: CM before TD"]);
    // The course's facts and its lead's words.
    expect([algebra.mutualized, algebra.leadNote, algebra.paceReason]).toEqual(["yes", "Week 8 holds the midterm.", "CM first, to prepare for the TDs"]);
    expect(waves.mutualized).toBe("no");
    // Not laid out: what Groups & CRNs says, as typed.
    expect(waves.strip).toEqual([]);
    expect(waves.lines).toEqual(["Weeks as typed on Groups & CRNs: 1 session - weeks 2 to 10"]);
  });

  it("lists every teacher of the classes, their answer without its reasons, and the blocks to draw", () => {
    const { teachers, weeks } = brief();
    expect(teachers.map((teacher) => [teacher.name, teacher.answer, teacher.classes])).toEqual([
      ["Nadia New", "No answer yet", ["MATH-233 TD 2 (31011)"]],
      ["Omar El Dakkak", "Sent 20 Nov", ["MATH-233 CM A (31001)", "MATH-233 TD 1 (31010)"]],
    ]);
    const omar = teachers[1];
    // The week's own block is listed, not drawn; the later one is drawn last, from week 5.
    expect(omar.blocks.map((block) => [block.hard, block.days, block.fromWeek])).toEqual([
      [true, [1], null],
      [false, [5], null],
      [true, [3], 5],
    ]);
    expect(JSON.stringify(omar)).not.toMatch(/school run|Hospital|far away/);
    // The weeks: week 10, then a week off, then week 11.
    expect(weeks.slice(2, 3)).toEqual([{ number: 3, monday: "2027-02-08", holidays: [], shorter: "Ramadan" }]);
    expect(weeks.slice(9, 12)).toEqual([
      { number: 10, monday: "2027-03-29", holidays: ["Wed 31 Mar Eid al-Fitr"] },
      { off: "2027-04-05", holidays: [] },
      { number: 11, monday: "2027-04-12", holidays: [] },
    ]);
  });

  it("opens with the semester at a glance: its dates, every period's rules, every holiday", () => {
    const { calendar, periods, holidays, weeks } = brief();
    expect(calendar).toBe("Week 1 starts Mon 25 Jan 2027 · 14 teaching weeks · ends Fri 7 May 2027");
    expect(periods).toEqual([
      {
        label: "Ramadan",
        from: "2027-02-08",
        to: "2027-03-09",
        words: "Ramadan, 8 Feb – 9 Mar: classes end by 15:00 · longest class 1h30 · shorter sessions: 1h30 lasts 1h15, 3h lasts 2h30, Mon–Fri",
        shorter: [
          { length: "1h30", lasts: "1h15" },
          { length: "3h", lasts: "2h30" },
        ],
        weeks: [3, 4, 5, 6],
      },
    ]);
    expect(holidays).toEqual(["Wed 31 Mar 2027 — Eid al-Fitr"]);
    expect(weeks).toHaveLength(15);
  });

  it("says a period of one day by its date, never the teachers it is not for", () => {
    const meeting = {
      label: "Department meeting 1", from: "2027-01-27", to: "2027-01-27", days: [3], endsBy: "", longest: null,
      blockFrom: "15:30", blockTo: "17:00", dailyMax: null, notFor: [{ id: "t1", name: "Sara Zaki" }, { id: "t2", name: "Hani Sayes" }],
    };
    const plan = { ...PLAN_SETTINGS, periods: [meeting] } as unknown as Plan;
    const { periods, dates } = briefOf({ sheets: sheets(), semester: "Semester 2 2026-27", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan, made: new Date("2026-11-27T08:00:00Z") });
    // User, 8 Dec 2026: "no need to mention prof exceptions in periods for everybody".
    expect(periods.map((period) => period.words)).toEqual(["Department meeting 1, 27 Jan: no classes 15:30–17:00, Wed"]);
    expect(dates.filter((date) => date.kind === "Period").map((date) => [date.name, date.between])).toEqual([["Department meeting 1", "15:30–17:00"]]);
    expect(JSON.stringify({ periods, dates })).not.toMatch(/Sara Zaki|Hani Sayes/);
  });

  it("says how many sessions a week holds, with a length only for a session lasting otherwise", () => {
    // User, 8 Dec 2026: the usual length once above the table, only the exceptions in the weeks.
    expect(cellWords([1.5, 1.5], 1.5)).toBe("2");
    expect(cellWords([2], 1.5)).toBe("1 × 2h");
    expect(cellWords([1.5, 3], 1.5)).toBe("1 + 1 × 3h");
    expect(cellWords([1.5, 1.5, 3, 3], 1.5)).toBe("2 + 2 × 3h");
    expect(cellParts([1.5, 3], 1.5).map((part) => [part.role, part.odd])).toEqual([
      ["count", false],
      ["operator", false],
      ["count", true],
      ["operator", true],
      ["length", true],
    ]);
    // A week of Ramadan's shorter sessions: the shorter length is that week's usual one.
    expect(cellWords([1.25, 1.25], 1.25)).toBe("2");
    // No length on the course yet: the count alone.
    expect(cellWords([0, 0], 0)).toBe("2");
  });

  it("says each course's usual session length once, above its weeks", () => {
    const [algebra] = brief().cohorts[0].courses;
    expect(algebra.strip.map((row) => [row.usual, row.inShorter])).toEqual([
      [1.5, [{ label: "Ramadan", length: 1.25 }]],
      [1.5, []],
      [1.5, [{ label: "Ramadan", length: 1.25 }]],
    ]);
    expect(sessionsLine(algebra.strip)).toBe("Each session lasts 1.5 h; 1.25 h in Ramadan's weeks.");
    // Rows of different lengths, each said.
    const td = { ...algebra.strip[2], usual: 3, inShorter: [{ label: "Ramadan", length: 2.5 }] };
    expect(sessionsLine([algebra.strip[0], td])).toBe("Each session lasts: CM part 1: 1.5 h · TD: 3 h; in Ramadan's weeks CM part 1 1.25 h, TD 2.5 h.");
  });

  it("warns before Part 1 of the shorter sessions, and the courses they leave short", () => {
    expect(shorterWarning(brief())).toEqual({
      title: "Shorter sessions in Ramadan",
      lines: [
        "Ramadan, weeks 3–6 (8 Feb – 9 Mar): a 1h30 session lasts 1h15, a 3h session lasts 2h30.",
        expect.stringContaining("each row's hours count it so"),
        "Short of their hours because of it: MATH-233.",
      ],
    });
    // No period with shorter sessions, no warning.
    const plan = { ...PLAN_SETTINGS, periods: [] } as unknown as Plan;
    expect(shorterWarning(briefOf({ sheets: sheets(), semester: "S2", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan }))).toBeNull();
  });

  it("asks nothing made up of a course Ramadan excuses, and says whom it excuses (9 Dec 2026)", () => {
    const excused = { ...PLAN, notMadeUp: [{ label: "Ramadan", weeks: [3, 4, 5, 6], for: ["L2-S4"] }] } as CoursePlan;
    const noMakeUp = [{ id: "c2", name: "L2-S4" }];
    const plan = { ...PLAN_SETTINGS, periods: [{ ...PLAN_SETTINGS.periods![0], noMakeUp }] } as unknown as Plan;
    const made = briefOf({ sheets: sheets(), semester: "S2", scope: "L2-S4", wishes: WISHES, plans: { ...PLANS, courses: [excused] }, plan });
    const [algebra] = made.cohorts[0].courses;
    // Its sessions still last 1.25 h in Ramadan's weeks; its hours count them in full, so only part 2 is short, of its own.
    expect(algebra.strip[0].cells["3"]).toEqual({ lengths: [1.25, 1.25], exams: 0, own: false, usual: 1.25 });
    expect(algebra.strip.map((row) => [row.laidOut, row.taken])).toEqual([
      [30, []],
      [13.5, []],
      [21, []],
    ]);
    expect(algebra.strip.map(offDueWords).filter(Boolean)).toEqual(["CM part 2: 13.5 h laid out of 15 h, 1.5 h short"]);
    expect(shorterWarning(made)?.lines).toEqual([
      expect.stringContaining("a 1h30 session lasts 1h15"),
      expect.stringContaining("each row's hours count it so"),
      "No need to make up Ramadan's time for L2-S4: courses taken only by that cohort count those sessions at their usual length.",
    ]);
  });

  it("says what it could not read", () => {
    const without = briefOf({ sheets: sheets(), semester: "S2", scope: "L2-S4", wishes: null, plans: null });
    expect(without.missing).toEqual(["teachers' answers", "course leads' weeks"]);
    expect(without.teachers.every((teacher) => teacher.answer === "No answer yet")).toBe(true);
  });

  it("is a PDF of the courses then the teachers, in words the font can set", async () => {
    const pdf = await buildBriefPdf(brief());
    const printed = pdfText(pdf);
    expect(printed.startsWith("%PDF")).toBe(true);
    for (const said of ["Timetabling brief", "Semester at a glance", "Periods for everybody", "Shorter sessions in Ramadan", "1 · Courses", "Key", "Laid out / due", "28 / 30 h", "2 · Teachers", "MATH-233 · Algebra 2", "Mutualized: Maths and Physics together", "Not mutualized", "Lead's note: Week 8 holds the midterm.", "Omar El Dakkak", "No answer yet"]) {
      expect(printed).toContain(printable(said).replace("·", "·"));
    }
    expect(printed).not.toMatch(/school run|Hospital|far away/);
  });

  it("sets a busy week of the semester at a glance on as many lines as it needs, never cut", async () => {
    const busy = {
      ...PLAN_SETTINGS,
      holidays: [...PLAN_SETTINGS.holidays, { date: "2027-02-09", label: "Commemoration Day and the National Day long weekend" }],
      periods: [
        ...(PLAN_SETTINGS.periods ?? []),
        { label: "Department meeting 2", from: "2027-02-10", to: "2027-02-10", days: [3], endsBy: "", longest: null, blockFrom: "15:30", blockTo: "17:00", dailyMax: null, notFor: [{ id: "t1", name: "Sara Zaki" }] },
        { label: "Research seminar on teaching with AI tools", from: "2027-02-11", to: "2027-02-11", days: [4], endsBy: "", longest: null, blockFrom: "12:00", blockTo: "14:00", dailyMax: null },
      ],
    } as unknown as Plan;
    const made = briefOf({ sheets: sheets(), semester: "Semester 2 2026-27", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan: busy, made: new Date("2026-11-27T08:00:00Z") });
    const pdf = await buildBriefPdf(made);
    const printed = pdfText(pdf);
    // Week 3 holds Ramadan, two periods of a day and a holiday: every word of each is set.
    for (const said of ["shorter sessions", "Department meeting 2", "Research seminar on teaching with AI tools", "National Day long weekend"]) expect(printed).toContain(said);
    expect(printed).not.toContain("Sara Zaki");
    if (process.env.BRIEF_OUT) writeFileSync(process.env.BRIEF_OUT, new Uint8Array(pdf));
  });

  it("keeps apart, for the Excel brief, each class's row of weeks, the exams and order, the dates and each line of an answer", () => {
    const made = brief();
    const [algebra, waves] = made.cohorts[0].courses;
    expect(algebra.classes.map((entry) => [entry.label, entry.rowKey])).toEqual([
      ["CM A", "CM:1"],
      ["TD 1", "TD"],
      ["TD 2", "TD"],
    ]);
    expect([algebra.exams, algebra.order, algebra.laidOut]).toEqual([["TD exam in week 8 (2nd session, 3 h)"], "In a week with both: CM before TD", true]);
    expect([waves.laidOut, waves.typed]).toEqual([false, ["1 session - weeks 2 to 10"]]);
    expect(made.dates).toEqual([
      { kind: "Period", name: "Ramadan", from: "2027-02-08", to: "2027-03-09", days: "Mon–Fri", endsBy: "15:00", longest: "1h30", between: "", dailyMax: "", shorter: "1h30 → 1h15, 3h → 2h30" },
      { kind: "Holiday", name: "Eid al-Fitr", from: "2027-03-31", to: "2027-03-31", days: "1 day", endsBy: "", longest: "", between: "", dailyMax: "", shorter: "" },
    ]);
    const [nadia, omar] = made.teachers;
    expect(nadia.rows.map((row) => row.kind)).toEqual(["No answer yet"]);
    expect(omar.rows.map((row) => [row.kind, row.day, row.from, row.to, row.weeks, row.details])).toEqual([
      ["Hard", "Mon", "08:00", "10:00", "Whole semester", ""],
      ["Hard", "Wed", "14:00", "16:00", "From week 5 (22 Feb)", ""],
      ["Hard", "Tue", "08:00", "18:00", "Week 6 only (Tue 2 Mar)", ""],
      ["Soft", "Fri", "08:00", "18:00", "Whole semester", ""],
      ["Hard limit", "", "", "", "Whole semester", omar.rows[4].details],
      ["Soft limit", "", "", "", "Whole semester", omar.rows[5].details],
      ["Needs", "", "", "", "", "PC room"],
      ["Note", "", "", "", "", "Happy to teach late."],
    ]);
    expect(JSON.stringify(made.teachers)).not.toMatch(/school run|Hospital|far away/);
  });

  it("is an Excel file of six tables: weeks, dates, classes week by week, courses, teachers, and every teacher's week", async () => {
    const ExcelJS = await import("exceljs");
    const buffer = await buildBriefWorkbook(brief());
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["Weeks", "Dates", "Classes", "Courses", "Teachers", "Teacher week"]);

    const weeks = book.getWorksheet("Weeks")!;
    expect(weeks.getCell("A1").value).toBe("Weeks — Semester 2 2026-27 · L2-S4");
    expect([1, 2, 3].map((column) => weeks.getRow(4).getCell(column).value)).toEqual([1, new Date(Date.UTC(2027, 0, 25)), new Date(Date.UTC(2027, 0, 29))]);
    // Week 10 holds Eid; the row after it is the break.
    expect(weeks.getCell("D13").value).toBe("Eid al-Fitr (Wed 31 Mar)");
    expect(weeks.getCell("A14").value).toBe("Break");
    expect(weeks.getCell("E6").value).toBe("Ramadan (Mon 8 Feb – Tue 9 Mar)");

    const dates = book.getWorksheet("Dates")!;
    expect([4, 5].map((row) => dates.getRow(row).getCell(1).value)).toEqual(["Period", "Holiday"]);
    expect(dates.getCell("F4").value).toBe("15:00");
    expect(dates.getCell("J3").value).toBe("Shorter sessions");
    expect((dates.getRow(3).values as unknown[]).includes("Not for")).toBe(false);

    const classes = book.getWorksheet("Classes")!;
    const heads = (classes.getRow(3).values as unknown[]).slice(1);
    expect(heads.slice(0, 10)).toEqual(["Cohort", "Course", "Title", "Class", "CRN", "Teacher", "Hours", "Laid out (h)", "Session (h)", "Students"]);
    expect(heads[10]).toBe("W1\n25 Jan");
    expect(heads[20]).toBe("Break\n5 Apr");
    const td1 = classes.getRow(5);
    expect([td1.getCell(4).value, td1.getCell(5).value]).toEqual(["TD 1", 31010]);
    // Week 8 is the eighteenth column: its TD has the exam, one usual session and one of 3 h, as rich text.
    expect(td1.getCell(18).text).toBe("1 + 1 × 3h E");
    const runs = (td1.getCell(18).value as { richText: { text: string; font: { bold?: boolean } }[] }).richText;
    expect(runs.map((run) => [run.text, Boolean(run.font.bold)])).toEqual([["1", true], [" + ", false], ["1", true], [" × ", false], ["3h", false], [" E", true]]);
    const cm = classes.getRow(4);
    expect(cm.getCell(11).text).toBe("2");
    // Ramadan's week 3: two sessions, of the shorter length. The class's hours laid out, red with why when short.
    expect(cm.getCell(13).text).toBe("2");
    expect(cm.getCell(8).value).toBe(28);
    expect(cm.getCell(8).note).toBe("CM part 1: 28 h laid out of 30 h, 2 h short (Ramadan's shorter sessions take 2 h)");
    expect(classes.getCell(3, 13).note).toBe("Periods: Ramadan (Mon 8 Feb – Tue 9 Mar)\nShorter sessions: Ramadan");
    const waves = classes.getRow(7);
    expect(waves.getCell(2).value).toBe("PHYS-222");
    expect(waves.getCell(heads.indexOf("Lead's weeks") + 1).value).toBe("Not laid out. Typed: 1 session - weeks 2 to 10");

    const courses = book.getWorksheet("Courses")!;
    expect(courses.getRow(4).getCell(8).value).toBe("CM before TD");
    expect(courses.getRow(4).getCell(10).value).toBe("Week 8 holds the midterm.");

    const teachers = book.getWorksheet("Teachers")!;
    expect(teachers.getRow(4).getCell(4).value).toBe("No answer yet");
    expect([5, 6].map((row) => teachers.getRow(row).getCell(4).value)).toEqual(["Hard", "Hard"]);

    // Omar's Monday 8–10 is hard red, his Friday soft yellow, his Wednesday 14–16 lighter (from week 5).
    const week = book.getWorksheet("Teacher week")!;
    const omar = week.getRow(6);
    expect(omar.getCell(1).value).toBe("Omar El Dakkak");
    const fill = (column: number) => (omar.getCell(column).fill as { fgColor?: { argb?: string } })?.fgColor?.argb;
    const slotsADay = 20;
    expect([fill(3), fill(6), fill(7)]).toEqual(["FFD9646A", "FFD9646A", undefined]);
    expect(fill(3 + 4 * slotsADay)).toBe("FFE9BD3A");
    expect(fill(3 + 2 * slotsADay + 12)).toBe("FFECB2B5");
    expect(omar.getCell(3).note).toBe("Hard Mon 08:00–10:00, whole semester");

    const text = JSON.stringify(book.worksheets.map((sheet) => sheet.getSheetValues()));
    expect(text).not.toMatch(/school run|Hospital|far away/);
    if (process.env.BRIEF_XLSX_OUT) writeFileSync(process.env.BRIEF_XLSX_OUT, new Uint8Array(buffer));
  });

  it("writes characters outside the font as a question mark", () => {
    expect(printable("Café — 08:00–10:00 · ok")).toBe("Café — 08:00–10:00 · ok");
    expect(printable("محمد 😀 → x")).toBe("???? ? -> x");
  });
});

describe("the weeks as placed on the Semester plan (15 Dec 2026)", () => {
  // CM A placed twice in week 1, and once in week 3, Ramadan's, 15 minutes shorter; TD 1 once in
  // week 2; TD 2 nowhere yet; nothing of PHYS-222.
  const section = (id: string, crn: string, component: string, groupLabel: string) => ({
    id, crn, parentCrn: "", courseCode: "MATH-233", title: "Algebra 2", ue: "", component, programmes: ["L2-S4"], groupLabel,
    teacherName: "", hours: null, hoursSaid: "", duration: "1.5", places: [], gone: false,
  });
  const placed = (sectionId: string, week: number, meetsOn: string, startsAt: string, endsAt: string, shortened?: { label: string; minutes: number; endsAt: string }) => ({
    seriesId: `${sectionId}-s`, sectionId, week, meetsOn, weekday: 1, startsAt, endsAt, room: "", moved: false, ...(shortened ? { shortened } : {}),
  });
  const calendar = {
    ...PLAN_SETTINGS,
    sections: [section("s-cm", "31001", "CM", "CM A"), section("s-td1", "31010", "TD", "TD 1"), section("s-td2", "31011", "TD", "TD 2")],
    series: [],
    classes: [
      placed("s-cm", 1, "2027-01-25", "08:15", "09:45"),
      placed("s-cm", 1, "2027-01-27", "08:15", "09:45"),
      placed("s-cm", 3, "2027-02-08", "08:15", "09:30", { label: "Ramadan", minutes: 15, endsAt: "09:45" }),
      placed("s-td1", 2, "2027-02-02", "10:00", "11:30"),
    ],
  } as unknown as Plan;
  const fromPlan = () =>
    briefOf({ sheets: sheets(), semester: "Semester 2 2026-27", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan: calendar, weeksFrom: "plan", made: new Date("2026-11-27T08:00:00Z") });

  it("gives each class placed a row of its own, its sessions week by week as placed", () => {
    const made = fromPlan();
    expect(made.weeksFrom).toBe("plan");
    const algebra = made.cohorts[0].courses.find((course) => course.code === "MATH-233")!;
    expect(algebra.placed).toBe(true);
    expect(algebra.strip.map((row) => row.label)).toEqual(["CM A", "TD 1"]);
    const [cm, td] = algebra.strip;
    expect(cm.cells["1"]).toEqual({ lengths: [1.5, 1.5], exams: 0, own: false, usual: 1.5 });
    // Ramadan's week: the usual session is the shorter one.
    expect(cm.cells["3"]).toEqual({ lengths: [1.25], exams: 0, own: false, usual: 1.25 });
    expect(cm).toMatchObject({ usual: 1.5, laidOut: 4.25, due: 30, taken: [{ label: "Ramadan", hours: 0.25 }], inShorter: [{ label: "Ramadan", length: 1.25 }] });
    expect(td.cells["2"].lengths).toEqual([1.5]);
    // Every class with its CRN, under its name in the strip and in the lines (15 Dec 2026).
    expect(algebra.strip.map((row) => row.crn)).toEqual(["31001", "31010"]);
    expect(offDueWords(cm)).toBe("CM A (31001): 4.25 h placed of 30 h, 25.75 h short (Ramadan's shorter sessions take 0.25 h)");
    // Each class follows its own row; one not placed follows none, and is named under the weeks.
    expect(algebra.classes.map((entry) => entry.rowKey)).toEqual(["class:0", "class:1", ""]);
    expect(algebra.lines).toContain("Not placed on the Semester plan yet: TD 2 (31011).");
    expect(made.cohorts[0].courses.find((course) => course.code === "PHYS-222")!.lines).toEqual(["Not placed on the Semester plan yet."]);
  });

  it("takes a class's usual length from how it is placed, and tells two classes of one name apart", () => {
    // TD 1 placed at 1h45 every week, though Groups & CRNs says 1.5; and a second "TD 1", a part.
    const odd = {
      ...calendar,
      sections: [...calendar.sections, section("s-td1b", "31099", "TD", "TD 1")],
      classes: [
        placed("s-td1", 2, "2027-02-02", "10:00", "11:45"),
        placed("s-td1", 7, "2027-03-09", "10:00", "11:45"),
        placed("s-td1b", 9, "2027-03-23", "10:00", "11:30"),
      ],
    } as unknown as Plan;
    const rows = [...sheets()];
    const algebraRows = rows[0].rows.filter((row) => row.crn === "31010");
    rows[0] = { ...rows[0], rows: [...rows[0].rows, ...algebraRows.map((row) => ({ ...row, crn: "31099" }))] };
    const made = briefOf({ sheets: rows, semester: "S2", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan: odd, weeksFrom: "plan" });
    const strip = made.cohorts[0].courses.find((course) => course.code === "MATH-233")!.strip;
    expect(strip.map(rowName)).toEqual(["TD 1 (31010)", "TD 1 (31099)"]);
    expect(strip[0].usual).toBe(1.75);
    expect(strip[0].cells["2"]).toMatchObject({ lengths: [1.75], own: false });
  });

  it("says a week of sessions of several lengths in its own cell, a line per length, in the 1 × 2h words", () => {
    // MATH-177's TD 1: 2 h, 1h45 and 1h30 in weeks 1-2, then 1h45 and 1h30.
    const row = {
      key: "class:0", label: "TD 1 · Mathematics", crn: "23697", hours: "30", placed: true, usual: 1.5, inShorter: [], laidOut: 30, due: 30, taken: [],
      cells: {
        "1": { lengths: [2, 1.75, 1.5], exams: 0, own: true, usual: 1.5 },
        "2": { lengths: [2, 1.75, 1.5], exams: 0, own: true, usual: 1.5 },
        "3": { lengths: [1.75, 1.5], exams: 0, own: true, usual: 1.5 },
        "4": { lengths: [1.75, 1.5], exams: 0, own: true, usual: 1.5 },
      },
    };
    expect(mixedRow(row)).toBe(true);
    // The usual sessions' count alone, then each other length as "1 × 1.75h", a line each.
    const words = (lengths: number[]) => cellLines(lengths, 1.5).map((line) => line.map((part) => part.text).join("").replace(/\s+/g, " "));
    expect(words([2, 1.75, 1.5])).toEqual(["1", "1 × 1.75h", "1 × 2h"]);
    expect(words([1.75, 1.75])).toEqual(["2 × 1.75h"]);
    // As tall as its fullest week: three lines.
    expect(stripRowHeight(row)).toBeGreaterThan(stripRowHeight({ ...row, cells: { "1": { lengths: [1.5, 1.5], exams: 0, own: false, usual: 1.5 } } }));
    // One session of another length still says it on one line.
    expect(mixedRow({ ...row, cells: { "1": { lengths: [2.5], exams: 0, own: true, usual: 2 } } })).toBe(false);
    // The most usual length once, then the classes apart from it.
    const two = { ...row, crn: "23695", usual: 2, cells: {} };
    expect(sessionsLine([two, { ...two, crn: "23696" }, row])).toBe("Each session lasts 2 h, except TD 1 · Mathematics (23697): 1.5 h.");
  });

  it("counts a shortened session in full where the course needn't make the period up", () => {
    const excused = { ...PLAN, notMadeUp: [{ label: "Ramadan", weeks: [3, 4, 5, 6], for: ["L2-S4"] }] } as CoursePlan;
    const made = briefOf({ sheets: sheets(), semester: "S2", scope: "L2-S4", wishes: WISHES, plans: { ...PLANS, courses: [excused] }, plan: calendar, weeksFrom: "plan" });
    const cm = made.cohorts[0].courses.find((course) => course.code === "MATH-233")!.strip[0];
    expect(cm.laidOut).toBe(4.5);
    expect(cm.taken).toEqual([]);
  });

  it("says where its weeks come from, and keeps the leads' weeks as before by default", async () => {
    expect(brief().weeksFrom).toBe("leads");
    expect(brief().cohorts[0].courses[0].placed).toBeUndefined();
    // No Semester plan to read: the leads' weeks, and the plan named as missing.
    const without = briefOf({ sheets: sheets(), semester: "S2", scope: "L2-S4", wishes: WISHES, plans: PLANS, plan: null, weeksFrom: "plan" });
    expect(without.weeksFrom).toBe("leads");
    expect(without.missing).toContain("Semester plan");
    // Both files are made from it.
    expect((await buildBriefPdf(fromPlan())).byteLength).toBeGreaterThan(1000);
    // A row's hours off what it is due are said on the row, in its hours column, not in a line
    // under the weeks that is hard to map back to the grid (15 Dec 2026).
    const printed = pdfText(await buildBriefPdf(fromPlan()));
    expect(printed).toContain("4.25 / 30 h");
    expect(printed).not.toContain("placed of 30 h");
    expect(printed).not.toContain("25.75 h short");
    expect((await buildBriefWorkbook(fromPlan())).byteLength).toBeGreaterThan(1000);
  });
});
