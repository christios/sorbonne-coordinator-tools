import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PlacedWeeks } from "@/components/PlacedWeeks";
import type { TeachingWeek } from "@/services/coursePlans";
import type { Place, PlanClass, PlanSection } from "@/services/semesterPlans";

const place = { cohortId: "c1", cohort: "L1", setId: "s-td", set: "TD", parentSetId: "", openToAll: false } as Place;
const section = (id: string, component: string, group: string, crn: string, hours: number) =>
  ({ id, crn, parentCrn: "", courseCode: "MATH-160", title: "Analysis", ue: "", component, programmes: [], groupLabel: group, teacherName: "", hours, hoursSaid: String(hours), duration: "2h", places: [place], gone: false, comments: "", position: 0, updatedAt: "", updatedBy: "" }) as PlanSection;
const lesson = (sectionId: string, week: number, endsAt = "10:00") =>
  ({ seriesId: `x-${sectionId}`, sectionId, week, meetsOn: "2027-01-11", moved: false, weekday: 1, startsAt: "08:00", endsAt, room: "", teacherName: "" }) as PlanClass;
const weeks: TeachingWeek[] = [1, 2, 3].map((week) => ({ week, monday: `2027-01-${String(4 + week * 7).padStart(2, "0")}`, holidays: [] }));

describe("a course's classes on the Semester plan, week by week (17 Dec 2026)", () => {
  it("gives each class its row, the classes of each week and its hours against what it is asked", () => {
    render(
      <PlacedWeeks
        courseCode="MATH-160"
        weeks={weeks}
        plan={{
          sections: [section("td2", "TD", "TD 2", "23692", 4), section("cm", "CM", "CM 1", "10036", 6), section("td1", "TD", "TD 1", "23691", 4)],
          classes: [lesson("cm", 1), lesson("cm", 2), lesson("cm", 3), lesson("td1", 1), lesson("td1", 1), lesson("td2", 2)],
        }}
      />,
    );
    const table = screen.getByRole("table", { name: "MATH-160 on the Semester plan, week by week" });
    const rows = within(table).getAllByRole("row").slice(1);
    // Lectures first, then the tutorials in order.
    expect(rows.map((row) => row.querySelector("[data-placed]")?.textContent)).toEqual(["6h of 6h", "4h of 4h", "2h of 4h"]);
    expect(rows.map((row) => within(row).getByRole("rowheader").firstElementChild?.textContent)).toEqual(["CM 110036", "TD 123691", "TD 223692"]);
    expect(rows.map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))).toEqual([
      ["1", "1", "1"],
      ["2", "·", "·"],
      ["·", "1", "·"],
    ]);
    expect(rows[2].querySelector("[data-placed]")?.className).toMatch(/8a6116/);
    expect(rows[0].querySelector("[data-placed]")?.className).toMatch(/2e7d55/);
  });

  it("counts against the full hours: a shortened class short of them, unless its course needn't make the time up", () => {
    render(
      <PlacedWeeks
        courseCode="MATH-160"
        weeks={weeks}
        plan={{ sections: [section("cm", "CM", "CM 1", "10036", 6)], classes: [lesson("cm", 1), lesson("cm", 2), lesson("cm", 3, "09:45")] }}
      />,
    );
    expect(document.querySelector("[data-placed]")?.textContent).toBe("5h45 of 6h");
  });

  it("counts as placed what a period takes that the course needn't make up, against the full hours", () => {
    render(
      <PlacedWeeks
        courseCode="MATH-160"
        weeks={weeks}
        plan={{ sections: [section("cm", "CM", "CM 1", "10036", 6)], classes: [lesson("cm", 1), lesson("cm", 2), lesson("cm", 3, "09:45")] }}
        cuts={new Map([["cm", { label: "Ramadan", hours: 0.25, for: ["L1"] }]])}
      />,
    );
    const total = document.querySelector("[data-placed]") as HTMLElement;
    expect(total.textContent).toBe("6h of 6h");
    expect(total.className).toMatch(/2e7d55/);
    expect(total.title).toBe("5h45 placed + 15 min that Ramadan takes: no need to make it up");
  });

  it("says when the course has no class on the plan", () => {
    render(<PlacedWeeks courseCode="PHYS-101" weeks={weeks} plan={{ sections: [], classes: [] }} />);
    expect(screen.getByText("PHYS-101 has no class on the Semester plan.")).toBeTruthy();
  });
});
