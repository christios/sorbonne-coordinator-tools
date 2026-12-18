/**
 * What a change on Groups & CRNs or the Group schema does to the Semester plan, said before it
 * is made (user, 18 Dec 2026: "warning dialogues whenever someone does something in groups and
 * CRNs or Group schema that might mess something up in semester plan, asking if user is sure").
 *
 * Anything that changes something on the plan is said, but only for classes that have something
 * placed: a change that touches nothing placed goes through without a word. Each class says what
 * happens to it, by the plan's own rules: a class is found again by its CRN first, wherever Groups
 * & CRNs now has it, then by its row; one CRN on two rows is one class for both; a placed class
 * whose row is gone stays on the calendar, marked, until somebody takes it off.
 */

import { clockHours } from "@/services/clockHours";
import { plannedHours, type Plan, type PlanSection } from "@/services/semesterPlans";

/** What happens to a placed class. */
export type PlanEffect =
  /** Its row goes: it stays on the calendar, marked, until somebody takes it off the plan. */
  | "stranded"
  /** Its CRN is cleared: it keeps the CRN and its classes until the CRN is entered on another row. */
  | "waits"
  /** Its CRN now belongs to another row: its classes go with it. */
  | "moves"
  /** Its CRN is entered on another row too: one class for both. */
  | "shared"
  /** It stays where it is, and something about it changes: its hours, its teacher, its name. */
  | "changes";

export type PlanTouch = {
  section: PlanSection;
  /** Its classes on the calendar, and their hours. */
  classes: number;
  hours: number;
  effect: PlanEffect;
  /** What happens to it, a sentence each. */
  says: string[];
};

/** A Groups & CRNs cell, as the plan names it: "group|course|sub-row|part". */
export type Cell = { groupId: string; courseId: string; majorId: string; part: number };

export function cellOf(text: string): Cell {
  const [groupId = "", courseId = "", majorId = "", part = "1"] = text.split("|");
  return { groupId, courseId, majorId, part: Number(part) || 1 };
}

export function cellKey(cell: Cell): string {
  return `${cell.groupId}|${cell.courseId}|${cell.majorId}|${cell.part || 1}`;
}

type Placed = Pick<Plan, "sections" | "classes">;

/** How the plan names a class: "MATH-002 TD 3". */
export function classNamed(section: Pick<PlanSection, "courseCode" | "groupLabel">): string {
  return [section.courseCode, section.groupLabel].filter(Boolean).join(" ");
}

/** "35h", "1h30": hours as written on a row, in the plan's way where they are a number. */
function hoursSaid(value: string): string {
  const text = value.trim();
  if (!text) return "none";
  const number = Number(text.replace(",", "."));
  return Number.isFinite(number) ? clockHours(number) : text;
}

export const STRANDED = "Stays on the calendar, marked “No longer on Groups & CRNs”, until someone takes it off the plan.";
const RECHECKED = "The plan checks again which classes may share its students.";

/** The classes on the calendar and their hours, by class, for those that have any. */
function placedOf(plan: Placed): Map<string, { classes: number; hours: number }> {
  const hours = plannedHours(plan);
  const held = new Map<string, { classes: number; hours: number }>();
  for (const entry of plan.classes) {
    const was = held.get(entry.sectionId) ?? { classes: 0, hours: hours.get(entry.sectionId) ?? 0 };
    held.set(entry.sectionId, { ...was, classes: was.classes + 1 });
  }
  return held;
}

/** The classes still on Groups & CRNs that have something placed, with their counts. */
function placedSections(plan: Placed | null | undefined): { section: PlanSection; classes: number; hours: number }[] {
  if (!plan) return [];
  const placed = placedOf(plan);
  return plan.sections
    .filter((section) => !section.gone && placed.has(section.id))
    .map((section) => ({ section, ...placed.get(section.id)! }));
}

function touch(held: { section: PlanSection; classes: number; hours: number }, effect: PlanEffect, says: string[]): PlanTouch {
  return { ...held, effect, says };
}

/**
 * Rows taken away — a set, a group, a course of a set, a sub-row, a part, a retired section —
 * and what that leaves of the placed classes they were: a class all of whose rows go stays on
 * the calendar, marked; one taught to other groups as well stays theirs.
 */
export function whenRemoved(plan: Placed | null | undefined, goes: (cell: Cell) => boolean, what: string): PlanTouch[] {
  const found: PlanTouch[] = [];
  for (const held of placedSections(plan)) {
    const cells = (held.section.cells ?? []).map(cellOf);
    const going = cells.filter(goes);
    if (!going.length) continue;
    found.push(
      going.length === cells.length
        ? touch(held, "stranded", [STRANDED])
        : touch(held, "changes", [`Stays on the plan for its other groups; ${what} comes off it.`]),
    );
  }
  return found;
}

/** Placed classes a change of names reaches, each with the name the plan will give it. */
export function whenRenamed(
  plan: Placed | null | undefined,
  reached: (cell: Cell) => boolean,
  rename: (groupLabel: string) => string,
): PlanTouch[] {
  return placedSections(plan).flatMap((held) => {
    if (!(held.section.cells ?? []).map(cellOf).some(reached)) return [];
    const next = rename(held.section.groupLabel);
    if (next === held.section.groupLabel) return [];
    return [touch(held, "changes", [`Called ${classNamed({ ...held.section, groupLabel: next })} on the plan.`])];
  });
}

/**
 * Placed classes whose students the plan reads differently after a change — a set linked or
 * unlinked, Goes with, In parallel with, sub-rows — so its clash checks change. Reached by their
 * cells, or by their places (a nested group that went with a group that goes, say).
 */
export function whenRegrouped(
  plan: Placed | null | undefined,
  reached: (cell: Cell, section: PlanSection) => boolean,
  why: string,
  then: string = RECHECKED,
): PlanTouch[] {
  return placedSections(plan).flatMap((held) =>
    (held.section.cells ?? []).map(cellOf).some((cell) => reached(cell, held.section))
      ? [touch(held, "changes", [why, then])]
      : [],
  );
}

/** What saving one Groups & CRNs row changes about it. Every field is optional: what is left out did not change. */
export type RowChange = {
  /** The cell the row's part is held in now. */
  cell: Cell;
  /** "TD 3": what the plan calls the row's group. */
  rowName: string;
  crn?: { from: string; to: string };
  /** The teachers' names; "" is nobody. */
  teacher?: { from: string; to: string };
  /** As the plan reads them: the part's own, else the course's. */
  hours?: { from: string; to: string };
  duration?: { from: string; to: string };
  /** Retired, marked not taught, or taken off as a part by this save. */
  removed?: boolean;
  /** A part is added after this one ("Taught in another part"). */
  handedOver?: boolean;
  /** The cell moved between the group's shared one and a sub-row's own. */
  regrouped?: boolean;
  /** Whether it needs no slot on the plan, before and after (18 Dec 2026). */
  untimed?: { from: boolean; to: boolean };
};

/** What saving a row does to the placed classes: its own, and one whose CRN it takes or shares. */
export function whenRowSaved(plan: Placed | null | undefined, change: RowChange): PlanTouch[] {
  if (!plan) return [];
  const key = cellKey(change.cell);
  if (change.removed) return whenRemoved(plan, (cell) => cellKey(cell) === key, change.rowName);
  const placed = placedSections(plan);
  const at = placed.find((held) => (held.section.cells ?? []).includes(key));
  const found: PlanTouch[] = [];
  const says: string[] = [];
  let mine: PlanEffect = "changes";

  const crn = change.crn && change.crn.from.trim() !== change.crn.to.trim() ? { from: change.crn.from.trim(), to: change.crn.to.trim() } : null;
  if (crn) {
    // The class the new CRN already is on the plan, if it is one, placed or not.
    const other = crn.to ? plan.sections.find((section) => !section.gone && section.crn === crn.to && !(section.cells ?? []).includes(key)) : undefined;
    const alone = at ? (at.section.cells ?? []).length <= 1 : false;
    if (other) {
      const held = placed.find((each) => each.section.id === other.id);
      if (held) {
        found.push(
          other.crnKept
            ? touch(held, "moves", [`Its classes come to ${change.rowName}: CRN ${crn.to} is this row's now.`])
            : touch(held, "shared", [
                `CRN ${crn.to} on ${change.rowName} too: one class for both, at the times placed, and its clashes checked for both groups.`,
              ]),
        );
      }
      if (at && alone) return [...found, touch(at, "stranded", [`This row becomes CRN ${crn.to}.`, STRANDED])];
      if (at) says.push(`Stays on the plan for its other groups; ${change.rowName} comes off it.`);
    } else if (!crn.to && at) {
      if (alone) {
        mine = "waits";
        says.push(`Keeps CRN ${crn.from} and its classes, marked, until ${crn.from} is entered on another row.`);
      } else {
        says.push(`Stays on the plan for its other groups; ${change.rowName} comes off it.`);
      }
    } else if (at) {
      says.push(crn.from ? `CRN ${crn.to} on the plan, not ${crn.from}.` : `Gets CRN ${crn.to} on the plan.`);
    }
  }

  if (at) {
    // Said against what the plan has now: it is what the coordinator sees there.
    if (change.teacher && change.teacher.from.trim() !== change.teacher.to.trim()) {
      const to = change.teacher.to.trim();
      const from = at.section.teacherName.trim() || change.teacher.from.trim();
      if (to !== from) {
        says.push(
          to
            ? `Taught by ${to}, not ${from || "nobody"}: its clashes and preferences are checked against ${to}'s.`
            : `Taught by nobody, not ${from}: no teacher's clashes or preferences are checked.`,
        );
      }
    }
    if (change.hours && change.hours.from.trim() !== change.hours.to.trim()) {
      const from = hoursSaid(at.section.hoursSaid || change.hours.from);
      if (hoursSaid(change.hours.to) !== from) says.push(`Hours to place: ${hoursSaid(change.hours.to)}, not ${from}.`);
    }
    if (change.duration && change.duration.from.trim() !== change.duration.to.trim()) {
      const from = hoursSaid(at.section.duration || change.duration.from);
      if (hoursSaid(change.duration.to) !== from) {
        says.push(`Sessions of ${hoursSaid(change.duration.to)}, not ${from}: the classes placed keep their times until they are moved on the plan.`);
      }
    }
    if (change.regrouped) says.push(`Its sub-rows change. ${RECHECKED}`);
    if (change.untimed && change.untimed.from !== change.untimed.to) {
      says.push(
        change.untimed.to
          ? "Marked as needing no slot: it leaves the classes still to place. What is placed stays on the calendar; delete it there if it does not meet."
          : "Timetabled again: it is back among the classes still to place.",
      );
    }
    if (change.handedOver) says.push("A next part is added: the plan gets one more class to place for this row. What is placed stays this part's.");
    if (says.length) found.unshift(touch(at, mine, says));
  }
  return found;
}

/** Several rows saved at once: one entry per class, its sentences together. */
export function whenRowsSaved(plan: Placed | null | undefined, changes: RowChange[]): PlanTouch[] {
  return merged(changes.flatMap((change) => whenRowSaved(plan, change)));
}

/**
 * One entry per class, whatever several reasons reached it for. Stranded wins over everything,
 * and a class that both moves and changes says both.
 */
export function merged(touches: PlanTouch[]): PlanTouch[] {
  const rank: Record<PlanEffect, number> = { stranded: 4, waits: 3, moves: 2, shared: 1, changes: 0 };
  const by = new Map<string, PlanTouch>();
  for (const each of touches) {
    const was = by.get(each.section.id);
    if (!was) {
      by.set(each.section.id, { ...each, says: [...each.says] });
      continue;
    }
    if (rank[each.effect] > rank[was.effect]) was.effect = each.effect;
    for (const line of each.says) if (!was.says.includes(line)) was.says.push(line);
    if (was.effect === "stranded") was.says = was.says.filter((line) => !line.startsWith("Stays on the plan for its other groups"));
  }
  return [...by.values()];
}
