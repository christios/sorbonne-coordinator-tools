import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WeekTimeline, type GridEditing } from "@/components/WeekTimeline";
import { nameStacks, type CalendarCourse, type PlacedSession } from "@/services/weekSchedule";

const COURSE: CalendarCourse = {
  crn: "22229", code: "MATH-002", title: "Elements of Calculus", label: "MATH-002", group: "GA", staff: "Bilal Maaz",
  tone: "solid", color: "#1f4e79", openable: true,
};
const BROKEN = "Hard constraint · Bilal Maaz: Tue 14:00–18:00 · every week — “School run”\nSoft constraint · Bilal Maaz: At most 2 days on campus";
const SESSION: PlacedSession = {
  crn: "22229", date: "2027-01-12", start: "15:00", end: "16:30", room: "5.111", clashes: false, wish: { level: "must", said: BROKEN },
};
const DRAG = "application/x-plan-section";

const week = (editing: Partial<GridEditing> = {}) =>
  render(
    <WeekTimeline
      weekStart={new Date(2027, 0, 11)}
      sessions={[SESSION]}
      courses={new Map([["22229", COURSE]])}
      today="2027-01-01"
      widthZoom={1}
      heightZoom={1}
      editing={{ onDraw: () => {}, onMove: () => {}, onOpen: () => {}, ...editing }}
    />,
  );

describe("a class on the plan's week", () => {
  it("tags the exam its course plan says, in the box and on its hover (26 Nov 2026)", () => {
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, wish: undefined, exam: true }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
      />,
    );
    const box = container.querySelector("[data-box]") as HTMLElement;
    expect(box.getAttribute("title")).toContain("Exam");
    expect(box.textContent).toContain("Exam");
  });

  it("says the class on its hover, and the wishes it breaks in its flag's bubble", async () => {
    const { container } = week();
    const box = container.querySelector("[data-box]") as HTMLElement;
    expect(box.getAttribute("title")).toContain("MATH-002");
    expect(box.getAttribute("title")).not.toContain("Constraint");
    const flag = container.querySelector("[data-flag]") as HTMLElement;
    expect(flag.getAttribute("title")).toBeNull();
    fireEvent.focus(flag);
    const bubble = await screen.findByRole("tooltip");
    expect(bubble.textContent).toContain("Breaks a hard constraint and a soft constraint");
    expect(bubble.textContent).toContain("Tue 14:00–18:00 · every week — “School run”");
    expect(bubble.textContent).toContain("At most 2 days on campus");
  });

  it("shows where a class dragged in would land, at its own length, red where it would clash", async () => {
    const judge = vi.fn(() => ({ worst: "must" as const, label: "Clash", said: "Same teacher as PHYS-126 · CM" }));
    const { container } = week({
      dropType: DRAG,
      onDrop: () => {},
      // An hour long, whatever the usual block.
      dropSlot: (slot) => ({ ...slot, end: `${String(Number(slot.start.slice(0, 2)) + 1).padStart(2, "0")}${slot.start.slice(2)}` }),
      judge,
    });
    const tuesday = screen.getByLabelText(/Tue.*drag along the hours to place a class/);
    const over = createEvent.dragOver(tuesday, { dataTransfer: { types: [DRAG], getData: () => "" } });
    Object.defineProperty(over, "clientX", { value: 40 });
    fireEvent(tuesday, over);
    const ghost = container.querySelector("[data-ghost]") as HTMLElement;
    expect(ghost.getAttribute("data-ghost")).toBe("must");
    expect(ghost.textContent).toMatch(/^(\d\d):(\d\d)–\d\d:\2· Clash$/);
    expect(judge).toHaveBeenCalledWith(expect.objectContaining({ date: "2027-01-12" }), null);
    // And what is wrong there, in the ⓘ's bubble beside it.
    expect((await screen.findByRole("tooltip")).textContent).toContain("Same teacher as PHYS-126 · CM");

    // Gone once the drag ends, wherever it ends.
    fireEvent(window, new Event("dragend"));
    expect(container.querySelector("[data-ghost]")).toBeNull();
  });
});

describe("a class Ramadan shortens (7 Dec 2026)", () => {
  it("has its period's icon in its corner, beside any flag, says why on its hover, and its usual length dashed", () => {
    const said = "Ramadan: 15 min shorter, usually until 16:30";
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, end: "16:15", shortened: { said, icon: "moon-star", until: "16:30" } }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
      />,
    );
    const moon = container.querySelector("[data-shortened]") as HTMLElement;
    expect(moon.getAttribute("title")).toBe(said);
    // The flag keeps the corner; the moon sits beside it.
    expect(moon.className).toContain("right-[22px]");
    expect((container.querySelector("[data-box]") as HTMLElement).getAttribute("title")).toContain(said);
    expect(moon.getAttribute("data-shortened")).toBe("moon-star");
    // The quarter of an hour it loses, dashed after it, as wide as a quarter of an hour of the box.
    const box = container.querySelector("[data-box]") as HTMLElement;
    const uncut = container.querySelector("[data-uncut]") as HTMLElement;
    const perMinute = (parseFloat(box.style.width) + 3) / 75;
    expect(parseFloat(uncut.style.width)).toBeCloseTo(15 * perMinute, 1);
    expect(parseFloat(uncut.style.left)).toBeCloseTo(parseFloat(box.style.left) + parseFloat(box.style.width), 1);
  });
});

describe("periods over the same hours", () => {
  // The LEA block (15:00–16:30) and Department meeting 1 (15:30–17:00) printed their names
  // over each other on Wednesday 27 Jan (user, 8 Dec 2026).
  it("stack their names one under the other, and side by side ones on one line", () => {
    const lea = { from: "15:00", to: "16:30", tone: "period" as const };
    const meeting = { from: "15:30", to: "17:00", tone: "period" as const };
    const evening = { from: "17:00", to: "23:59", tone: "period" as const };
    const wish = { from: "15:00", to: "18:00", tone: "cant" as const };
    expect(nameStacks([meeting, wish, lea, evening])).toEqual([[2, 0], [3]]);
    expect(nameStacks([lea])).toEqual([[0]]);
  });

  it("write the names in full, wrapping before a class that would hide them", () => {
    const wednesday = "2027-01-13";
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, date: wednesday, start: "16:30", end: "18:00", wish: undefined }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
        shading={(date) =>
          date === wednesday
            ? [
                { from: "15:00", to: "16:30", tone: "period", title: "LEA block: no classes 15:00–16:30", name: "LEA block" },
                { from: "15:30", to: "17:00", tone: "period", title: "Department meeting 1: no classes 15:30–17:00", name: "Department meeting 1" },
              ]
            : []
        }
      />,
    );
    const [lea, meeting] = [...container.querySelectorAll("[data-period-name]")] as HTMLElement[];
    expect(lea.textContent).toBe("LEA block");
    expect(meeting.textContent).toBe("Department meeting 1");
    expect(meeting.className).not.toContain("truncate");
    // One stack, the meeting's name under the LEA block's, from its own start.
    expect(meeting.parentElement).toBe(lea.parentElement);
    const perMinute = parseFloat((container.querySelector("[data-shade]") as HTMLElement).style.width) / 90;
    expect(parseFloat(meeting.style.marginLeft)).toBeCloseTo(30 * perMinute + 4, 1);
    // The LEA block's name has its whole stretch; the meeting's stops at 16:30, where the class starts.
    expect(parseFloat(lea.style.width)).toBeCloseTo(90 * perMinute - 8, 1);
    expect(parseFloat(meeting.style.width)).toBeCloseTo(60 * perMinute - 8, 1);
  });
});
