import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WeekTimeline, type GridEditing } from "@/components/WeekTimeline";
import type { CalendarCourse, PlacedSession } from "@/services/weekSchedule";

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
