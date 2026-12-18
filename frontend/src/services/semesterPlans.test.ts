import { describe, expect, it } from "vitest";

import {
  clashesOf,
  keptApart,
  endOf,
  groupWords,
  mayShareStudents,
  plannedHours,
  studentsOf,
  uncutEnd,
  withUsualEnd,
  weeksSaid,
  type Place,
  type Plan,
  type PlanClass,
  type PlanSection,
} from "@/services/semesterPlans";

function section(id: string, fields: Partial<PlanSection> = {}): PlanSection {
  return {
    id,
    crn: id,
    parentCrn: "",
    courseCode: "MATH-002",
    title: "",
    ue: "",
    component: "TD",
    programmes: ["FYS"],
    groupLabel: "",
    teacherName: "",
    hours: null,
    hoursSaid: "",
    duration: "",
    places: [],
    gone: false,
    comments: "",
    position: 0,
    updatedAt: "",
    updatedBy: "",
    ...fields,
  };
}

/** A group of a set of a cohort, as Groups & CRNs places a class. */
function at(cohort: string, set: string, group: string, fields: Partial<Place> = {}): Place {
  return {
    cohortId: cohort,
    cohort,
    setId: `${cohort}-${set}`,
    set,
    parentSetId: "",
    openToAll: false,
    onlyGroup: false,
    groupId: `${cohort}-${set}-${group}`,
    group,
    parentGroupIds: [],
    parallelWith: [],
    majorId: "",
    majors: [],
    ...fields,
  };
}

function lesson(sectionId: string, fields: Partial<PlanClass> = {}): PlanClass {
  return {
    seriesId: `series-${sectionId}`,
    sectionId,
    week: 1,
    meetsOn: "2027-01-12",
    weekday: 2,
    startsAt: "08:30",
    endsAt: "10:00",
    room: "",
    teacherName: "",
    moved: false,
    ...fields,
  };
}

function plan(sections: PlanSection[], classes: PlanClass[]): Plan {
  return {
    termCode: "262720",
    semesterId: "plan:262720",
    name: "S2",
    weekOne: "2027-01-11",
    weeks: 14,
    without: [],
    holidays: [],
    updatedAt: "",
    updatedBy: "",
    sections,
    series: [],
    classes,
    skipped: [],
  };
}

describe("weeks said the way a timetable says them", () => {
  it("runs consecutive weeks together", () => {
    expect(weeksSaid([1, 2, 3, 4, 5, 7, 9, 10, 11])).toBe("Weeks 1–5, 7, 9–11");
    expect(weeksSaid([6])).toBe("Week 6");
    expect(weeksSaid([])).toBe("No weeks");
  });
});

describe("which classes may share students", () => {
  it("keeps parallel groups of one course apart, and the lecture with every group", () => {
    const lecture = section("cm", { component: "CM" });
    const g1 = section("g1", { groupLabel: "G1" });
    const g2 = section("g2", { groupLabel: "G2" });
    expect(mayShareStudents(g1, g2)).toBe(false);
    expect(mayShareStudents(lecture, g1)).toBe(true);
  });

  it("does not count two French groups, but counts a French group against anything else of its year", () => {
    const french = section("f1", { courseCode: "SCEN-101", component: "Language" });
    const other = section("f2", { courseCode: "SCEN-101", component: "Language" });
    const tutorial = section("td", { courseCode: "MATH-006", groupLabel: "G3" });
    expect(mayShareStudents(french, other)).toBe(false);
    expect(mayShareStudents(french, tutorial)).toBe(true);
  });

  it("says nothing across programmes", () => {
    expect(mayShareStudents(section("a"), section("b", { programmes: ["L1"], courseCode: "MATH-114" }))).toBe(false);
  });
});

describe("whose students two groups of Groups & CRNs are", () => {
  const td1 = at("L1-S2", "TD", "1");
  const td2 = at("L1-S2", "TD", "2");

  it("keeps the groups of one set apart, and the cohorts apart", () => {
    expect(studentsOf(td1, td1)).toBe("same");
    expect(studentsOf(td1, td2)).toBe("none");
    expect(studentsOf(td1, at("L2-S2", "TD", "1"))).toBe("none");
  });

  it("puts a nested group with the groups it goes with, and the cohort's one lecture with everybody", () => {
    const philosophy = at("L1-S2", "PHIL-TD", "1", { parentSetId: td1.setId, parentGroupIds: [td1.groupId] });
    expect(studentsOf(philosophy, td1)).toBe("same");
    expect(studentsOf(td2, philosophy)).toBe("none");
    expect(studentsOf(at("L1-S2", "CM", "1", { onlyGroup: true }), td2)).toBe("same");
  });

  it("follows links two deep: TD-RDNS in TD, TD in CM (18 Dec 2026)", () => {
    const cmA = at("FYS", "CM", "A");
    const cmB = at("FYS", "CM", "B");
    const td4 = at("FYS", "TD", "4", { parentSetId: cmA.setId, parentGroupIds: [cmA.groupId], ancestors: { [cmA.setId]: [cmA.groupId] } });
    const td3 = at("FYS", "TD", "3", { parentSetId: cmB.setId, parentGroupIds: [cmB.groupId], ancestors: { [cmB.setId]: [cmB.groupId] } });
    const rdns4 = at("FYS", "TD-RDNS", "4", {
      parentSetId: td4.setId,
      parentGroupIds: [td4.groupId],
      ancestors: { [td4.setId]: [td4.groupId], [cmA.setId]: [cmA.groupId] },
    });
    const tdm3 = at("FYS", "TD-M", "3", {
      parentSetId: td3.setId,
      parentGroupIds: [td3.groupId],
      ancestors: { [td3.setId]: [td3.groupId], [cmB.setId]: [cmB.groupId] },
    });
    // Against the set two links up: CM A's students, none of CM B's. It used to be "maybe" both ways.
    expect(studentsOf(rdns4, cmA)).toBe("same");
    expect(studentsOf(cmB, rdns4)).toBe("none");
    // One link up, as before.
    expect(studentsOf(rdns4, td3)).toBe("none");
    // Two sets each linked under TD, and under CM through it: different CM groups, no student in common.
    expect(studentsOf(rdns4, tdm3)).toBe("none");
  });

  it("cannot say for a language group or two sets that cut the cohort differently", () => {
    expect(studentsOf(td1, at("FYS-S2", "LANG", "A0-F1", { openToAll: true }))).toBe("maybe");
    expect(studentsOf(td1, at("L1-S2", "MTP", "2A"))).toBe("maybe");
    // …but two language groups never share a student.
    expect(studentsOf(at("FYS-S2", "LANG", "A0-F1", { openToAll: true }), at("FYS-S2", "LANG", "A0-F2", { openToAll: true }))).toBe("none");
  });

  it("finds nobody in common between classes for other majors, however the majors are spelled (16 Dec 2026)", () => {
    const physics = { majors: ["PHYS - Physics"] };
    const maths = { majors: ["MATH - Mathematics"] };
    // FYS PHYS-008 TP 1 (one group, nested in TD-P 1) against MATH-008 TD-M 2 (nested in TD, with TD 2 and TD 4).
    const tp = at("FYS", "TP", "1", { onlyGroup: true, parentSetId: "FYS-TD-P", parentGroupIds: ["FYS-TD-P-1"], ...physics });
    const tdm2 = at("FYS", "TD-M", "2", { parentSetId: "FYS-TD", parentGroupIds: ["FYS-TD-2", "FYS-TD-4"], ...maths });
    expect(studentsOf(tp, tdm2)).toBe("none");
    // FYS PHYS-008 ALL 1 (physics) against MATH-006 TD-M 1.
    const all = at("FYS", "ALL", "1", { onlyGroup: true, ...physics });
    expect(studentsOf(all, at("FYS", "TD-M", "1", { parentSetId: "FYS-TD", parentGroupIds: ["FYS-TD-1"], ...maths }))).toBe("none");
    // MATH-002 TD k, maths and physics, against PHYS-008 TD-P 1: still may share.
    const tdk = at("FYS", "TD", "2", { majors: ["MATH - Mathematics", "PHYS - Physics"] });
    expect(studentsOf(tdk, at("FYS", "TD-P", "1", physics))).toBe("maybe");
    // L1 MATH-175 AS-TD 1 (with TD 1 and TD 3, the cohort's codes) against MATH-160 TD 3: the same students.
    const asTd = at("L1", "AS-TD", "1", { parentSetId: "L1-TD", parentGroupIds: ["L1-TD-1", "L1-TD-3"], majors: ["MATH", "PHYS"] });
    expect(studentsOf(asTd, at("L1", "TD", "3", maths))).toBe("same");
    // L1's one lecture group, taught PHYS-119 for physics and MATH-160 for maths: other students.
    const cm = at("L1", "CM", "1", { onlyGroup: true });
    expect(studentsOf({ ...cm, ...physics }, { ...cm, ...maths })).toBe("none");
    expect(studentsOf({ ...cm, ...physics }, { ...cm, majors: ["MATH", "PHYS"] })).toBe("same");
    // A shared set names no majors: everybody's.
    expect(studentsOf(at("FYS", "CM", "1", { onlyGroup: true }), tp)).toBe("same");
  });

  it("takes a nested set of one group for its parent groups' students, not the whole cohort", () => {
    const tp = at("FYS", "TP", "1", { onlyGroup: true, parentSetId: "FYS-TD-P", parentGroupIds: ["FYS-TD-P-1"] });
    expect(studentsOf(tp, at("FYS", "TD-M", "2", { parentSetId: "FYS-TD", parentGroupIds: ["FYS-TD-2"] }))).toBe("maybe");
    // Two nested sets going with other groups of one parent set: apart.
    const left = at("L1", "AS-TD", "1", { parentSetId: "L1-TD", parentGroupIds: ["L1-TD-1"] });
    const right = at("L1", "PHIL-TD", "2", { parentSetId: "L1-TD", parentGroupIds: ["L1-TD-2"] });
    expect(studentsOf(left, right)).toBe("none");
    expect(studentsOf(left, at("L1", "PHIL-TD", "1", { parentSetId: "L1-TD", parentGroupIds: ["L1-TD-1"] }))).toBe("maybe");
  });

  it("is what a clash between two such classes goes by", () => {
    const one = section("a", { places: [td1] });
    const other = section("b", { courseCode: "PHYS-126", places: [td2] });
    const lecture = section("c", { courseCode: "MATH-114", places: [at("L1-S2", "CM", "1", { onlyGroup: true })] });
    expect(mayShareStudents(one, other)).toBe(false);
    expect(mayShareStudents(one, lecture)).toBe(true);
  });
});

describe("how long a class dropped on the week is", () => {
  it("is one session as Groups & CRNs says it, or the slot when it says none or two", () => {
    expect(endOf(section("a", { duration: "1.5" }), "08:30", "10:00")).toBe("10:00");
    expect(endOf(section("a", { duration: "3" }), "13:00", "14:30")).toBe("16:00");
    expect(endOf(section("a", { duration: "1, 2" }), "13:00", "14:30")).toBe("14:30");
    expect(endOf(section("a"), "13:00", "14:30")).toBe("14:30");
  });
});

describe("clashes", () => {
  it("finds the same teacher and the same room at overlapping hours, and not back-to-back classes", () => {
    const a = section("a", { courseCode: "MATH-002", programmes: ["L2"] });
    const b = section("b", { courseCode: "PHYS-203", programmes: ["L3"] });
    const first = lesson("a", { teacherName: "Samar Ghantous", room: "5.104" });
    const second = lesson("b", { startsAt: "09:30", endsAt: "11:00", teacherName: "samar ghantous", room: "5.104" });
    const after = lesson("b", { seriesId: "later", startsAt: "10:00", endsAt: "11:30", teacherName: "Samar Ghantous" });
    const found = clashesOf(plan([a, b], [first, second]));
    expect(found.get(first)?.map((clash) => clash.kind).sort()).toEqual(["room", "teacher"]);
    expect(clashesOf(plan([a, b], [first, after])).size).toBe(0);
  });
});

describe("groups the Group schema keeps apart (18 Dec 2026)", () => {
  // FYS: Mathematics Readiness 4 never at the same time as TD 3; TD-M 3 sits inside TD 3.
  const td3 = at("FYS", "TD", "3");
  const rdns4 = at("FYS", "TD-RDNS", "4", { notWith: [td3.groupId] });
  const tdm3 = at("FYS", "TD-M", "3", { parentSetId: td3.setId, parentGroupIds: [td3.groupId], ancestors: { [td3.setId]: [td3.groupId] } });

  it("keeps a group from the one it names, and from groups nested under it, either way round", () => {
    expect(keptApart(rdns4, td3)).toBe(true);
    expect(keptApart(td3, rdns4)).toBe(true);
    expect(keptApart(tdm3, rdns4)).toBe(true);
    expect(keptApart(rdns4, at("FYS", "TD", "2"))).toBe(false);
  });

  it("is a clash of its own on the plan, said instead of may share students", () => {
    const readiness = section("r", { courseCode: "SCEN-102", programmes: ["FYS"], places: [rdns4] });
    const tutorial = section("t", { courseCode: "MATH-008", programmes: ["FYS"], places: [tdm3] });
    const one = lesson("r", { startsAt: "10:30", endsAt: "12:30" });
    const other = lesson("t", { startsAt: "11:00", endsAt: "12:00" });
    expect(clashesOf(plan([readiness, tutorial], [one, other])).get(one)?.map((clash) => clash.kind)).toEqual(["apart"]);
  });
});

describe("hours placed", () => {
  it("adds up each class's length", () => {
    const placed = plannedHours(plan([section("a")], [lesson("a"), lesson("a", { week: 2, startsAt: "10:15", endsAt: "11:15" })]));
    expect(placed.get("a")).toBe(2.5);
  });
});

describe("what a box calls a class's group", () => {
  it("puts the type before a group, once", () => {
    expect(groupWords(section("a", { component: "TD", groupLabel: "G1" }), false)).toBe("TD G1");
    expect(groupWords(section("b", { component: "TD", groupLabel: "TD 2" }), false)).toBe("TD 2");
  });

  it("calls a class from Groups & CRNs by its set and group", () => {
    expect(groupWords(section("a", { component: "TD", groupLabel: "RDNS 3", places: [at("FYS-S2", "RDNS", "3")] }), false)).toBe("RDNS 3");
  });

  it("names one of several parallel classes with no group of its own", () => {
    const french = section("f", { component: "Language", title: "French A0 F4" });
    expect(groupWords(french, true)).toBe("French A0 F4");
    expect(groupWords(section("cm", { component: "CM" }), false)).toBe("CM");
  });
});

describe("a class Ramadan shortens, moved on the calendar (7 Dec 2026)", () => {
  const ramadan = { label: "Ramadan", from: "2027-02-08", to: "2027-03-05", days: [1, 2, 3, 4, 5], blockFrom: "", blockTo: "", shorter: [{ length: 90, cut: 15 }] };
  const shortened = { meetsOn: "2027-02-09", shortened: { label: "Ramadan", minutes: 15, endsAt: "10:00" } };

  it("is saved at the full length its shorter one comes from", () => {
    // Drawn 08:30–09:45, dropped at 11:00–12:15: a 1h30 class from 11:00.
    expect(uncutEnd(shortened, "11:00", "12:15", [ramadan])).toBe("12:30");
    // Stretched to a length Ramadan makes from none: saved as said.
    expect(uncutEnd(shortened, "11:00", "12:00", [ramadan])).toBe("12:00");
    // A class it doesn't shorten: as said.
    expect(uncutEnd({ meetsOn: "2027-02-09" }, "11:00", "12:15", [ramadan])).toBe("12:15");
  });

  it("is changed at its usual length, a class shortened by hand too (9 Dec 2026)", () => {
    // MATH-177's CM, saved on its own at 1h45 in Ramadan: moved to Wednesday, it moves as a 2 h class.
    expect(withUsualEnd(shortened, { weekday: 3 }, "10:00")).toEqual({ weekday: 3, endsAt: "10:00" });
    // An end said already is kept; no change is still none; a class Ramadan leaves alone, as said.
    expect(withUsualEnd(shortened, { startsAt: "09:00", endsAt: "10:30" }, "10:00")).toEqual({ startsAt: "09:00", endsAt: "10:30" });
    expect(withUsualEnd(shortened, {}, "10:00")).toEqual({});
    expect(withUsualEnd({}, { weekday: 3 }, "10:00")).toEqual({ weekday: 3 });
  });
});
