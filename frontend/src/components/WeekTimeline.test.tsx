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

  it("is red when placed where it clashes, as the drag showed, with the clash first on its flag (16 Dec 2026)", async () => {
    const clash = "Clash · Same teacher as PHYS-126 · CM (15:30–17:00)";
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, clashes: true, clashMust: true, wish: { level: "must", said: `${clash}\n${BROKEN.split("\n")[1]}` } }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
      />,
    );
    const box = container.querySelector("[data-box]") as HTMLElement;
    expect(box.className).toContain("outline-[#d92d20]");
    expect(box.className).not.toContain("outline-[#d9a441]");
    // Said on the flag, not twice.
    expect(box.getAttribute("title")).not.toContain("PHYS-126");
    const flag = container.querySelector("[data-flag]") as HTMLElement;
    expect(flag.dataset.flag).toBe("must");
    fireEvent.focus(flag);
    const bubble = await screen.findByRole("tooltip");
    expect(bubble.textContent).toContain("Clashes with a class, breaks a soft constraint");
    expect(bubble.textContent).toContain("Same teacher as PHYS-126 · CM (15:30–17:00)");
  });

  it("keeps an overlap amber where the calendar only knows two classes overlap", () => {
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, clashes: true, wish: undefined }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
      />,
    );
    const box = container.querySelector("[data-box]") as HTMLElement;
    expect(box.className).toContain("outline-[#d9a441]");
    expect(box.getAttribute("title")).toContain("overlaps another class");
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

  it("takes a class from the page's list even when the browser hides what the drag carries (9 Dec 2026)", () => {
    // Ahmed Slimani's calendar refused every class from the list with a no-entry pointer.
    const onDrop = vi.fn();
    week({ dropType: DRAG, onDrop, carrying: "section-7" });
    const tuesday = screen.getByLabelText(/Tue.*drag along the hours to place a class/);
    const transfer = { types: [] as string[], getData: () => "", dropEffect: "none" };

    const over = createEvent.dragOver(tuesday, { dataTransfer: transfer });
    fireEvent(tuesday, over);
    expect(over.defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe("copy");

    const drop = createEvent.drop(tuesday, { dataTransfer: transfer });
    fireEvent(tuesday, drop);
    expect(onDrop).toHaveBeenCalledWith("section-7", expect.objectContaining({ date: "2027-01-12" }));
  });

  it("still refuses a drag that is nothing of the page's", () => {
    week({ dropType: DRAG, onDrop: () => {} });
    const tuesday = screen.getByLabelText(/Tue.*drag along the hours to place a class/);
    const over = createEvent.dragOver(tuesday, { dataTransfer: { types: ["Files"], getData: () => "", dropEffect: "none" } });
    fireEvent(tuesday, over);
    expect(over.defaultPrevented).toBe(false);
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
    // Written over the grid (17 Dec 2026): each name on its block's tint, so no grid line crosses its letters.
    expect((lea.firstElementChild as HTMLElement).className).toMatch(/bg-\[#faf1df\]/);
  });
});

describe("the time cursor (17 Dec 2026)", () => {
  const drawn = (timeCursor: boolean) =>
    render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, wish: undefined }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
        timeCursor={timeCursor}
      />,
    );

  it("follows the pointer down the week, its time on the hours across the top, and goes when it leaves", () => {
    const { container } = drawn(true);
    const line = container.querySelector("[data-time-cursor]") as HTMLElement;
    const label = container.querySelector("[data-time-cursor-label]") as HTMLElement;
    const content = line.parentElement as HTMLElement;
    pointer(content, "pointermove", { clientX: 300, clientY: 60 });
    expect(line.style.display).toBe("block");
    expect(label.style.display).toBe("block");
    const first = label.textContent ?? "";
    expect(first).toMatch(/^\d\d:\d[05]$/);
    pointer(content, "pointermove", { clientX: 500, clientY: 60 });
    expect((label.textContent ?? "") > first).toBe(true);
    expect(parseFloat(line.style.left) - parseFloat(label.style.left)).toBeGreaterThan(0);
    // Over the days down the side, none.
    pointer(content, "pointermove", { clientX: 5, clientY: 60 });
    expect(line.style.display).toBe("none");
    pointer(content, "pointermove", { clientX: 500, clientY: 60 });
    pointer(content, "pointerout", { clientX: -10, clientY: -10 });
    expect(line.style.display).toBe("none");
    expect(label.style.display).toBe("none");
  });

  it("is only there when asked for", () => {
    const { container } = drawn(false);
    expect(container.querySelector("[data-time-cursor]")).toBeNull();
  });
});

// jsdom has no PointerEvent: a mouse event of the pointer's name carries where it is.
const pointer = (target: Window | Element, type: string, at: { clientX: number; clientY: number; button?: number }) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, ...at }));

/** The grid's box as a screen would size it: jsdom lays nothing out. */
function sized<T>(width: number, height: number, run: () => T): T {
  const sizes = { clientWidth: width, clientHeight: height };
  const held = Object.fromEntries(Object.keys(sizes).map((key) => [key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)]));
  for (const [key, value] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
  try {
    return run();
  } finally {
    for (const [key, descriptor] of Object.entries(held)) if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
  }
}
const rect = (top: number, height: number) =>
  ({ top, bottom: top + height, left: 0, right: 900, height, width: 900, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

describe("a class picked up on the plan (user, 9 Dec 2026)", () => {
  // Five days sharing 626 high: each about 120, the class 40 of it.
  const plan = () =>
    render(
      <WeekTimeline
        fills
        weekStart={new Date(2027, 0, 11)}
        sessions={[SESSION]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={0}
        editing={{ onDraw: () => {}, onMove: () => {}, onOpen: () => {} }}
      />,
    );

  // The box under the pointer was the whole day's height: ten classes tall on a busy Tuesday.
  it("keeps its own width and height while it is moved, hanging from where it was pressed", () =>
    sized(1000, 626, () => {
      const { container } = plan();
      const box = container.querySelector("[data-box]") as HTMLElement;
      const tuesday = screen.getByLabelText(/Tue.*drag along the hours to place a class/);
      const day = parseFloat(tuesday.style.height);
      vi.spyOn(tuesday, "getBoundingClientRect").mockReturnValue(rect(200, day));
      vi.spyOn(box, "getBoundingClientRect").mockReturnValue(rect(210, 40));
      pointer(box, "pointerdown", { button: 0, clientX: 500, clientY: 220 });
      pointer(window, "pointermove", { clientX: 560, clientY: 260 });
      const ghost = container.querySelector("[data-ghost]") as HTMLElement;
      expect(ghost.style.height).toBe("40px");
      expect(ghost.style.width).toBe(box.style.width);
      // Pressed 10 below its top, the pointer 60 down the day: its top is 50 down.
      expect(ghost.style.top).toBe("50px");
      // Never out of its day: dragged past its foot, it stops at it.
      pointer(window, "pointermove", { clientX: 560, clientY: 600 });
      const top = parseFloat((container.querySelector("[data-ghost]") as HTMLElement).style.top);
      expect(top + 40).toBeLessThanOrEqual(day);
      expect(top + 40).toBeGreaterThan(day - 10);
      fireEvent(window, new Event("pointercancel"));
    }));

  it("keeps its height while it is made longer", () =>
    sized(1000, 626, () => {
      const { container } = plan();
      const box = container.querySelector("[data-box]") as HTMLElement;
      const tuesday = screen.getByLabelText(/Tue.*drag along the hours to place a class/);
      vi.spyOn(tuesday, "getBoundingClientRect").mockReturnValue(rect(200, parseFloat(tuesday.style.height)));
      vi.spyOn(box, "getBoundingClientRect").mockReturnValue(rect(230, 40));
      // Its right-hand end, pulled 60 further along the day.
      const end = parseFloat(box.style.left) + parseFloat(box.style.width);
      pointer(box.querySelector(".cursor-ew-resize") as HTMLElement, "pointerdown", { button: 0, clientX: end, clientY: 240 });
      pointer(window, "pointermove", { clientX: end + 60, clientY: 240 });
      const ghost = container.querySelector("[data-ghost]") as HTMLElement;
      expect(ghost.style.height).toBe("40px");
      expect(ghost.style.top).toBe("30px");
      expect(parseFloat(ghost.style.width)).toBeGreaterThan(parseFloat(box.style.width));
      fireEvent(window, new Event("pointercancel"));
    }));
});

describe("a week with no classes (user, 9 Dec 2026)", () => {
  it("is as big as a busy one: its days share the height it is given, its line over them", () =>
    sized(1000, 626, () => {
      const { container } = render(
        <WeekTimeline
          fills
          weekStart={new Date(2027, 0, 11)}
          // The semester's classes, none of them this week.
          sessions={[{ ...SESSION, date: "2027-02-02" }]}
          courses={new Map([["22229", COURSE]])}
          today="2027-01-01"
          widthZoom={1}
          heightZoom={1}
          editing={{ onDraw: () => {}, onMove: () => {}, onOpen: () => {} }}
        />,
      );
      const days = screen.getAllByLabelText(/drag along the hours to place a class/);
      const height = days.reduce((total, day) => total + parseFloat(day.style.height), 0);
      // The 626 less the hours across the top (26) and a line between days.
      expect(height).toBeGreaterThan(590);
      expect(container.querySelector("[data-nothing]")?.textContent).toBe("No classes this week.");
    }));
});

describe("a class's hover on the plan (user, 9 Dec 2026)", () => {
  it("is a bubble with the class and what more there is, rather than a line of text", async () => {
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[{ ...SESSION, wish: undefined }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
        editing={{ onDraw: () => {}, onMove: () => {}, onOpen: () => {} }}
        about={() => <span>Bilal Maaz’s preferences</span>}
      />,
    );
    const box = container.querySelector("[data-box]") as HTMLElement;
    expect(box.getAttribute("title")).toBeNull();
    fireEvent.focus(box);
    const bubble = await screen.findByRole("tooltip");
    expect(bubble.textContent).toContain("MATH-002 · GA");
    expect(bubble.textContent).toContain("CRN 22229");
    expect(bubble.textContent).toContain("Bilal Maaz’s preferences");
  });
});

describe("the rooms' first column (9 Dec 2026)", () => {
  it("is as wide as its longest room name and what it seats, and never cuts a name", () => {
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[SESSION, { ...SESSION, room: "3.024-Oval" }, { ...SESSION, room: "4.009/.011" }]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
        rowsBy="room"
        day="2027-01-12"
        squeeze={{ width: true }}
        seatsOf={(room) => (room === "3.024-Oval" ? 154 : 24)}
      />,
    );
    const names = [...container.querySelectorAll("div.sticky > span[title]:first-child")] as HTMLElement[];
    expect(names.map((name) => name.textContent)).toEqual(["3.024-Oval", "4.009/.011", "5.111"]);
    for (const name of names) expect(name.className).not.toContain("truncate");
    // Squeezed to fit the screen it was 96 px: "3.024-Oval" and "154 seats" need more.
    const width = parseFloat((names[0].parentElement as HTMLElement).style.width);
    expect(width).toBeGreaterThan(130);
  });
});

describe("a class the pointer is on (9 Dec 2026)", () => {
  it("is told to the plan as the pointer comes onto it, and again as it leaves", () => {
    const onHover = vi.fn();
    const { container } = render(
      <WeekTimeline
        weekStart={new Date(2027, 0, 11)}
        sessions={[SESSION]}
        courses={new Map([["22229", COURSE]])}
        today="2027-01-01"
        widthZoom={1}
        heightZoom={1}
        onHover={onHover}
      />,
    );
    const box = container.querySelector("[data-box]") as HTMLElement;
    fireEvent.pointerEnter(box);
    expect(onHover).toHaveBeenLastCalledWith(SESSION);
    fireEvent.pointerLeave(box);
    expect(onHover).toHaveBeenLastCalledWith(null);
  });
});
