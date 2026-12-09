import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PlanPreferencesCard } from "@/components/PlanPreferencesCard";
import type { WishTeacher, Wishes } from "@/services/teacherWishes";

const WISHES = {
  status: "submitted",
  lines: [
    { key: "soft", kind: "preference", level: "would", days: [1], from: 8, to: 10, repeat: "all", week: "", comment: "" },
    { key: "hard", kind: "constraint", level: "must", days: [2], from: 14, to: 18, repeat: "all", week: "", comment: "School run" },
    // A day away in another week, and one in the week on screen.
    { key: "away", kind: "constraint", level: "must", days: [5], from: 8, to: 19, repeat: "once", week: "2027-03-01", comment: "Conference" },
    { key: "here", kind: "constraint", level: "must", days: [3], from: 8, to: 19, repeat: "once", week: "2027-01-11", comment: "" },
    { key: "maxDays", kind: "maxDays", level: "would", value: 3, comment: "" },
  ],
} as unknown as Wishes;
const TEACHER = { teacherId: "t1", name: "Bilal Maaz", email: "", wishes: WISHES } as WishTeacher;

describe("a teacher's preferences, in a class's hover on the plan (user, 9 Dec 2026)", () => {
  it("lists the hard constraints first, then the soft, and the limits, with the teacher's reasons", () => {
    render(<PlanPreferencesCard teacherName="Bilal Maaz" teacher={TEACHER} monday="2027-01-11" broken={new Set(["hard"])} />);
    const items = screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(items[0]).toMatch(/^Hard constraintTue 14:00–18:00 · whole semester — this class breaks it“School run”$/);
    expect(items[1]).toMatch(/^Hard constraintWed /);
    expect(items[2]).toMatch(/^Soft constraintMon 08:00–10:00/);
    expect(items[3]).toBe("Soft constraintAt most 3 days on campus");
    // The day away in March is not this week's: counted, not listed.
    expect(items.join()).not.toContain("Conference");
    expect(screen.getByText("And 1 hard constraint in other weeks.")).toBeTruthy();
  });

  it("says so when the teacher has not answered, or there is no teacher yet", () => {
    const { rerender } = render(
      <PlanPreferencesCard teacherName="Bilal Maaz" teacher={{ ...TEACHER, wishes: null }} monday="2027-01-11" broken={new Set()} />,
    );
    expect(screen.getByText(/Bilal Maaz hasn.t given their preferences for this semester/)).toBeTruthy();
    rerender(<PlanPreferencesCard teacherName="" teacher={null} monday="2027-01-11" broken={new Set()} />);
    expect(screen.getByText("No teacher yet, so no preferences.")).toBeTruthy();
  });
});
