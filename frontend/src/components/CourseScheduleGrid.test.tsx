import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { CourseScheduleGrid, type ScheduleDraft } from "@/components/CourseScheduleGrid";
import type { TeachingWeek } from "@/services/coursePlans";

const PLAN = {
  courseCode: "MATH-372",
  components: { CM: { hours: 6, length: 1.5 }, TD: { hours: null, length: null }, TP: { hours: null, length: null } },
};
// Week 2 holds a holiday; the week of 8 Feb is a week off between Weeks 2 and 3.
const WEEKS: TeachingWeek[] = [
  { week: 1, monday: "2027-01-25", holidays: [] },
  { week: 2, monday: "2027-02-01", holidays: [{ date: "2027-02-03", label: "Founders' Day" }] },
  { week: 3, monday: "2027-02-15", holidays: [] },
];

function Grid({ start }: { start: ScheduleDraft }) {
  const [value, setValue] = useState(start);
  return <CourseScheduleGrid plan={PLAN} weeks={WEEKS} value={value} onChange={setValue} />;
}

describe("the week-by-week grid, around holidays and weeks off (24 Nov 2026)", () => {
  it("shows a week off as an empty dashed column, with nothing to fill in", () => {
    render(<Grid start={{ weeks: {}, lengths: {} }} />);
    expect(screen.getByRole("columnheader", { name: /Off\s*8 Feb/ })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Week of 8 Feb: no classes" })).toBeTruthy();
    expect(screen.getAllByRole("textbox").map((box) => box.getAttribute("aria-label"))).toEqual([
      "CM sessions in week 1",
      "CM sessions in week 2",
      "CM sessions in week 3",
    ]);
  });

  it("says a holiday once a session is put in its week, and no longer once it is taken out", () => {
    render(<Grid start={{ weeks: { CM: { "1": 1 } }, lengths: {} }} />);
    expect(document.querySelector("[data-holidays]")).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "CM sessions in week 2" }), { target: { value: "1" } });
    expect(document.querySelector("[data-holidays]")?.textContent).toBe(
      "Week 2 has a holiday (Wed 3 Feb, Founders' Day): no class that day.",
    );

    fireEvent.change(screen.getByRole("textbox", { name: "CM sessions in week 2" }), { target: { value: "" } });
    expect(document.querySelector("[data-holidays]")).toBeNull();
  });
});

describe("a group taught in parts (25 Nov 2026)", () => {
  const SPLIT = {
    courseCode: "MATH-233",
    components: { CM: { hours: 4, length: 2, split: "all" as const }, TD: { hours: null, length: null }, TP: { hours: null, length: null } },
    parts: {
      "CM:1": { hours: 2, length: 2, teachers: ["Sudarshan Shinde"], groups: ["CM Mathematics"], crns: ["23904"] },
      "CM:2": { hours: 2, length: 2, teachers: ["Grace Younes"], groups: ["CM Mathematics"], crns: ["23905"] },
    },
  };
  function Parts() {
    const [value, setValue] = useState<ScheduleDraft>({ weeks: {}, lengths: {} });
    return (
      <>
        <CourseScheduleGrid plan={SPLIT} weeks={WEEKS} value={value} onChange={setValue} />
        <output data-testid="weeks">{JSON.stringify(value.weeks)}</output>
      </>
    );
  }

  it("lays each part out on a row of its own, saying who teaches it", () => {
    render(<Parts />);
    expect(screen.getByText("Part 1")).toBeTruthy();
    expect(screen.getByText("Grace Younes")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "CM sessions in week 1" })).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "CM part 2 sessions in week 3" }), { target: { value: "1" } });
    expect(JSON.parse(screen.getByTestId("weeks").textContent ?? "{}")).toEqual({ "CM:2": { "3": 1 } });
  });
});

describe("Ramadan's shorter sessions (7 Dec 2026)", () => {
  // Week 3 is Ramadan's: the CM's 1h30 lasts 1h15 there. 6 h set: four sessions before Ramadan was.
  const RAMADAN_WEEKS: TeachingWeek[] = [
    { week: 1, monday: "2027-01-25", holidays: [] },
    { week: 2, monday: "2027-02-01", holidays: [] },
    { week: 3, monday: "2027-02-08", holidays: [], shorter: { label: "Ramadan", cuts: [{ length: 1.5, cut: 0.25 }] } },
  ];
  const SHORTENED = { ...PLAN, shorter: { CM: { "3": 1.25 } } };
  function Ramadan({ start }: { start: ScheduleDraft }) {
    const [value, setValue] = useState(start);
    return (
      <>
        <CourseScheduleGrid plan={SHORTENED} weeks={RAMADAN_WEEKS} value={value} onChange={setValue} />
        <output data-testid="lengths">{JSON.stringify(value.lengths)}</output>
      </>
    );
  }

  it("counts its week's sessions shorter, says what it takes, and is met again once made up", () => {
    render(<Ramadan start={{ weeks: { CM: { "1": 1, "2": 1, "3": 2 } }, lengths: {} }} />);
    expect(screen.getByRole("columnheader", { name: /3/ }).getAttribute("title")).toBe("Ramadan: shorter sessions this week (1h30 → 1h15)");
    expect(screen.getByRole("button", { name: /Length of the CM sessions in week 3: 1.25 h/ })).toBeTruthy();
    expect(document.querySelector("[data-total='CM']")?.textContent).toBe("5.5 of 6 h");
    expect(document.querySelector("[data-shorter]")?.textContent).toBe(
      "Ramadan takes 0.5 h off the CM: add sessions in other weeks, or lengthen one (0.5 h still to make up).",
    );

    // Made up with a 2 h session in week 2: met, and nothing more to say.
    fireEvent.click(screen.getByRole("button", { name: /Length of the CM session in week 2/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Hours the CM session lasts in week 2" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(document.querySelector("[data-total='CM']")?.textContent).toBe("6 of 6 h");
    expect(document.querySelector("[data-shorter]")).toBeNull();
  });

  it("asks nothing made up for a cohort Ramadan excuses, FYS, and says so (9 Dec 2026)", () => {
    const fys = { ...SHORTENED, notMadeUp: [{ label: "Ramadan", weeks: [3], for: ["FYS"] }] };
    render(<CourseScheduleGrid plan={fys} weeks={RAMADAN_WEEKS} value={{ weeks: { CM: { "1": 1, "2": 1, "3": 2 } }, lengths: {} }} onChange={() => {}} />);
    // Still 1.25 h each in Ramadan's week, but counted in full: the 6 h are met.
    expect(screen.getByRole("button", { name: /Length of the CM sessions in week 3: 1.25 h/ })).toBeTruthy();
    expect(document.querySelector("[data-total='CM']")?.textContent).toBe("6 of 6 h");
    expect(document.querySelector("[data-shorter]")).toBeNull();
    expect(document.querySelector("[data-not-made-up]")?.textContent).toBe("Ramadan takes 0.5 h off the CM: no need to make it up for FYS.");
  });

  it("never saves the shorter length as the lead's own: it stays Ramadan's", () => {
    render(<Ramadan start={{ weeks: { CM: { "3": 2 } }, lengths: {} }} />);
    fireEvent.click(screen.getByRole("button", { name: /Length of the CM sessions in week 3/ }));
    expect(screen.getByText(/Ramadan: 1.25 h each this week/)).toBeTruthy();
    // Marking an exam leaves the lengths as they were: shortened by Ramadan, kept by nobody.
    fireEvent.click(screen.getByRole("checkbox", { name: "CM session 2 in week 3 is an exam" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByTestId("lengths").textContent).toBe("{}");
  });
});
