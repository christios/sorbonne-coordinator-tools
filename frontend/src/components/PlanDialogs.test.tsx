import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DropWeeksDialog, PlanClassDialog, ScopeDialog, WeekPicker } from "@/components/PlanDialogs";
import type { Plan } from "@/services/semesterPlans";
import type { WishTeacher } from "@/services/teacherWishes";

describe("the question a change to a repeating class asks", () => {
  const ask = (week: number, onChoose = vi.fn()) =>
    render(
      <ScopeDialog
        open
        verb="change"
        when="Tuesday 19 Jan"
        week={week}
        firstWeek={1}
        count={14}
        movedApart={2}
        busy={false}
        onChoose={onChoose}
        onClose={() => {}}
      />,
    );

  it("offers this and the following only after the series' first week", () => {
    const { unmount } = ask(1);
    expect(screen.queryByRole("radio", { name: /following/ })).toBeNull();
    unmount();
    ask(3);
    expect(screen.getByRole("radio", { name: /following/ })).toBeTruthy();
  });

  it("says that the whole series puts the classes changed on their own back in line", () => {
    ask(3);
    expect(screen.getByRole("radio", { name: /All classes/ }).textContent).toContain("2 changed on their own will follow");
  });

  it("answers this class unless told otherwise", () => {
    const onChoose = vi.fn();
    ask(3, onChoose);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChoose).toHaveBeenCalledWith("one");
    fireEvent.click(screen.getByRole("radio", { name: /following/ }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChoose).toHaveBeenLastCalledWith("following");
  });
});

describe("the weeks a class meets in", () => {
  it("takes the odd weeks in one press, and a week on or off in another", () => {
    const onChange = vi.fn();
    render(<WeekPicker count={6} value={[1, 2]} onChange={onChange} dateOf={() => "11 Jan"} />);
    fireEvent.click(screen.getByRole("button", { name: "Odd weeks" }));
    expect(onChange).toHaveBeenLastCalledWith([1, 3, 5]);
    fireEvent.click(screen.getByRole("button", { name: "4" }));
    expect(onChange).toHaveBeenLastCalledWith([1, 2, 4]);
  });
});

describe("placing a class", () => {
  it("shows the chosen class's teacher from Groups & CRNs, to be changed there", async () => {
    const plan = {
      termCode: "262720",
      semesterId: "plan:262720",
      name: "S2",
      weekOne: "2027-01-11",
      weeks: 14,
      without: [],
      holidays: [],
      updatedAt: "",
      updatedBy: "",
      series: [],
      classes: [],
      skipped: [],
      sections: [
        {
          id: "s1", crn: "22229", parentCrn: "", courseCode: "MATH-002", title: "Elements of Calculus GA- CM", ue: "",
          component: "CM", programmes: ["FYS"], groupLabel: "GA", teacherName: "Bilal Maaz", hours: 60, hoursSaid: "60CM",
          duration: "1.5", places: [], gone: false, comments: "", position: 0, updatedAt: "", updatedBy: "",
        },
        {
          id: "s2", crn: "22230", parentCrn: "", courseCode: "MATH-002", title: "Elements of Calculus GB- CM", ue: "",
          component: "CM", programmes: ["FYS"], groupLabel: "GB", teacherName: "", hours: 60, hoursSaid: "60CM",
          duration: "", places: [], gone: true, comments: "", position: 1, updatedAt: "", updatedBy: "",
        },
      ],
    } satisfies Plan;
    const onSave = vi.fn();
    render(
      <PlanClassDialog
        open
        plan={plan}
        rooms={[]}
        initial={{ sectionId: "", weekday: 1, startsAt: "08:30", endsAt: "10:00", room: "", teacherName: "", weeks: [1, 2], note: "" }}
        busy={false}
        error=""
        onSave={onSave}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Class" }));
    // A class no longer on Groups & CRNs is not offered.
    expect(screen.queryByText(/GB- CM/)).toBeNull();
    fireEvent.click(await screen.findByText("MATH-002 · Elements of Calculus GA- CM · GA"));
    expect(screen.getByText("Bilal Maaz")).toBeTruthy();
    expect(screen.getByText(/Set on Groups & CRNs/)).toBeTruthy();
    expect(screen.queryByPlaceholderText("Bilal Maaz")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Place it" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ sectionId: "s1" }));
  });
});

const BARE: Plan = {
  termCode: "262720",
  semesterId: "plan:262720",
  name: "S2",
  weekOne: "2027-01-11",
  weeks: 14,
  without: [],
  holidays: [],
  periods: [],
  updatedAt: "",
  updatedBy: "",
  series: [],
  classes: [],
  skipped: [],
  sections: [
    {
      id: "s1", crn: "22229", parentCrn: "", courseCode: "MATH-002", title: "Elements of Calculus GA- CM", ue: "",
      component: "CM", programmes: ["FYS"], groupLabel: "GA", teacherName: "Bilal Maaz", teacherId: "t-bilal", hours: 60,
      hoursSaid: "60CM", duration: "1.5", places: [], gone: false, comments: "", position: 0, updatedAt: "", updatedBy: "",
    },
  ],
};

/** Every Tuesday afternoon, a constraint: the school run. */
const RUN = { id: "run", kind: "constraint" as const, days: [2], from: 14, to: 18, repeat: "all" as const, week: "", comment: "School run" };

describe("a class beside its teacher's wishes", () => {
  const bilal = (wishes: WishTeacher["wishes"]): WishTeacher => ({ teacherId: "t-bilal", name: "Bilal Maaz", email: "", wishes });
  const open = (teacher: WishTeacher, weekday: number) =>
    render(
      <PlanClassDialog
        open
        plan={BARE}
        rooms={[]}
        initial={{ sectionId: "s1", weekday, startsAt: "15:00", endsAt: "16:30", room: "", teacherName: "", weeks: [1], note: "" }}
        busy={false}
        error=""
        onSave={() => {}}
        onClose={() => {}}
        wishTeachers={[teacher]}
      />,
    );

  it("folds them to a line, and opens to the list, constraints first, the ones this time breaks marked", () => {
    open(
      bilal({
        status: "submitted", blocks: [RUN], limits: { freeDay: 1 }, limitKinds: {},
        needs: "A lab", note: "", comments: {}, overCapReason: "", source: "coordinator", submittedAt: "", updatedAt: "", updatedBy: "",
        lines: [
          { key: "freeDay", kind: "freeDay", value: 1, level: "would", comment: "" },
          { ...RUN, key: "run", level: "must" },
        ],
      }),
      2,
    );
    expect(screen.getByText("1 hard constraint · 1 soft")).toBeTruthy();
    expect(screen.getByText("· 1 broken at this time")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Bilal Maaz's preferences" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    const items = within(screen.getByRole("list", { name: "Bilal Maaz's preferences" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(items).toEqual(["Hard constraintTue 14:00–18:00 · whole semester — this time breaks it“School run”", "Soft constraintMonday free"]);
    expect(screen.getByText("Needs: A lab")).toBeTruthy();
  });

  it("says first what goes wrong at the time chosen", () => {
    open(
      bilal({
        status: "submitted", blocks: [RUN], limits: {}, limitKinds: {},
        needs: "", note: "", comments: {}, overCapReason: "",
        source: "coordinator", submittedAt: "", updatedAt: "", updatedBy: "",
        lines: [{ ...RUN, key: "run", level: "must" }],
      }),
      2,
    );
    const strip = screen.getByRole("status");
    expect(strip.textContent).toContain("1 problem at this time");
    expect(within(strip).getByText("Hard constraint · Bilal Maaz: Tue 14:00–18:00 · whole semester — “School run”")).toBeTruthy();
  });

  it("says when the teacher hasn't answered", () => {
    open(bilal(null), 2);
    expect(screen.getByText(/Bilal Maaz hasn.t given their preferences/)).toBeTruthy();
  });
});

describe("unticking weeks that have classes placed (18 Dec 2026)", () => {
  const going = [1, 2, 3, 4, 5, 7].map((week) => ({ week, when: `Mon ${week + 24} Jan` }));
  const asked = (onlyThis?: { week: number; when: string }) => {
    const handlers = { onKeepEditing: vi.fn(), onOnlyThis: vi.fn(), onTakeOff: vi.fn() };
    render(
      <DropWeeksDialog
        open
        name="PHYS-006 ALL 1"
        weeks={[1, 2, 3, 4, 5, 6, 7]}
        kept={[6]}
        going={going}
        onlyThis={onlyThis}
        busy={false}
        {...handlers}
      />,
    );
    return handlers;
  };

  it("says how many classes come off, which weeks and which days, before they go", () => {
    const { onTakeOff, onKeepEditing } = asked();
    const dialog = screen.getByRole("dialog", { name: "Take 6 classes off the plan?" });
    expect(dialog.textContent).toContain("PHYS-006 ALL 1 meets in weeks 1–7. Saved with week 6 ticked, it no longer meets in weeks 1–5, 7.");
    expect(within(screen.getByRole("list", { name: "Classes that come off" })).getAllByRole("listitem").map((each) => each.textContent)).toEqual([
      "W1 Mon 25 Jan",
      "W2 Mon 26 Jan",
      "W3 Mon 27 Jan",
      "W4 Mon 28 Jan",
      "W5 Mon 29 Jan",
      "W7 Mon 31 Jan",
    ]);
    expect(dialog.textContent).toContain("The weeks ticked are the weeks this class meets, not the weeks a change is for.");
    expect(screen.queryByRole("button", { name: /Change only/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onKeepEditing).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Take the 6 off" }));
    expect(onTakeOff).toHaveBeenCalled();
  });

  it("offers the change for the one class the window was opened from, keeping every week", () => {
    const { onOnlyThis, onTakeOff } = asked({ week: 6, when: "Mon 30 Jan" });
    expect(screen.getByRole("dialog").textContent).toContain("To change only week 6’s class (Mon 30 Jan) and keep every other week as it is, choose “Change only week 6”.");
    fireEvent.click(screen.getByRole("button", { name: "Change only week 6" }));
    expect(onOnlyThis).toHaveBeenCalled();
    expect(onTakeOff).not.toHaveBeenCalled();
  });
});
